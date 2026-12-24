"""Upload a finished video (+ thumbnail) to YouTube with the YouTube Data API v3.

Credentials come from the environment (GitHub secrets): YOUTUBE_CLIENT_ID,
YOUTUBE_CLIENT_SECRET and YOUTUBE_REFRESH_TOKEN (get the token once with
``python automation/youtube_auth.py``). Uses a resumable upload that survives network drops.

Note: uploads from Google Cloud projects that YouTube has not audited are forced to
"private" by YouTube, whatever privacy is requested (see automation/README.md).
"""
from __future__ import annotations

import os
import re
import time
from pathlib import Path
from typing import Callable

import httpx

TOKEN_URL = "https://oauth2.googleapis.com/token"
API = "https://www.googleapis.com/youtube/v3"
UPLOAD = "https://www.googleapis.com/upload/youtube/v3"
CHUNK = 16 * 1024 * 1024  # multiple of 256 KiB
RETRY_STATUS = {500, 502, 503, 504}


class YouTubeError(RuntimeError):
    pass


def configured() -> bool:
    return all(os.environ.get(k) for k in ("YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET", "YOUTUBE_REFRESH_TOKEN"))


def _err(resp: httpx.Response) -> str:
    try:
        e = resp.json().get("error")
        if isinstance(e, dict):
            reason = ", ".join(x.get("reason", "") for x in e.get("errors", []) if x.get("reason"))
            return f"HTTP {resp.status_code} {e.get('message', '')}" + (f" ({reason})" if reason else "")
        if isinstance(e, str):
            return f"HTTP {resp.status_code} {e}: {resp.json().get('error_description', '')}"
    except ValueError:
        pass
    return f"HTTP {resp.status_code} {resp.text[:300]}"


def access_token(http: httpx.Client) -> str:
    resp = http.post(TOKEN_URL, data={
        "client_id": os.environ["YOUTUBE_CLIENT_ID"],
        "client_secret": os.environ["YOUTUBE_CLIENT_SECRET"],
        "refresh_token": os.environ["YOUTUBE_REFRESH_TOKEN"],
        "grant_type": "refresh_token",
    })
    if resp.status_code != 200:
        hint = " - run automation/youtube_auth.py again and update YOUTUBE_REFRESH_TOKEN" if "invalid_grant" in resp.text else ""
        raise YouTubeError(f"could not get an access token: {_err(resp)}{hint}")
    return resp.json()["access_token"]


def _clean(text: str) -> str:
    return re.sub(r"[<>]", "", text or "").strip()


def build_body(meta: dict, settings: dict) -> dict:
    title = _clean(meta.get("title") or "Lesson")[:100]
    desc = _clean(meta.get("description") or "")
    footer = _clean(settings.get("descriptionFooter") or "")
    if footer:
        desc = f"{desc}\n\n{footer}" if desc else footer
    desc = desc.encode("utf-8")[:4900].decode("utf-8", "ignore")
    tags, total = [], 0
    for t in [*(meta.get("tags") or []), *(settings.get("extraTags") or [])]:
        t = _clean(str(t)).replace(",", " ")[:60]
        cost = len(t) + (2 if " " in t else 0) + 1
        if t and t.lower() not in {x.lower() for x in tags} and total + cost <= 480:
            tags.append(t)
            total += cost
    status = {
        "privacyStatus": settings.get("privacy", "public"),
        "selfDeclaredMadeForKids": bool(settings.get("madeForKids", False)),
        "embeddable": True,
    }
    if "containsSyntheticMedia" in settings:
        status["containsSyntheticMedia"] = bool(settings["containsSyntheticMedia"])
    if meta.get("publishAt"):  # scheduled: YouTube keeps it private and makes it public at this time
        status["privacyStatus"] = "private"
        status["publishAt"] = str(meta["publishAt"])
    lang = settings.get("language") or "en"
    return {
        "snippet": {"title": title, "description": desc, "tags": tags, "categoryId": str(settings.get("categoryId", "27")),
                    "defaultLanguage": lang, "defaultAudioLanguage": lang},
        "status": status,
    }


def _check_channel(http: httpx.Client, headers: dict, expected: str | None) -> str:
    resp = http.get(f"{API}/channels", params={"part": "id,snippet", "mine": "true"}, headers=headers)
    if resp.status_code != 200:
        raise YouTubeError(f"could not read your channel: {_err(resp)}")
    items = resp.json().get("items") or []
    if not items:
        raise YouTubeError("the signed-in Google account has no YouTube channel")
    ids = [i["id"] for i in items]
    if expected and expected not in ids:
        raise YouTubeError(f"the token belongs to channel {ids[0]}, not {expected} - sign in with the right account "
                           "in automation/youtube_auth.py (choose the brand account of your channel)")
    return expected or ids[0]


def _upload_file(http: httpx.Client, session_url: str, video: Path, headers: dict, log, sleep) -> dict:
    size = video.stat().st_size
    offset, failures = 0, 0
    with open(video, "rb") as fh:
        while True:
            fh.seek(offset)
            chunk = fh.read(CHUNK)
            end = offset + len(chunk) - 1
            try:
                resp = http.put(session_url, content=chunk, headers={**headers, "Content-Range": f"bytes {offset}-{end}/{size}"})
            except httpx.HTTPError as exc:
                resp, why = None, f"network error {exc}"
            else:
                why = _err(resp)
            if resp is not None and resp.status_code in (200, 201):
                return resp.json()
            if resp is not None and resp.status_code == 308:
                rng = resp.headers.get("range")
                offset = int(rng.rsplit("-", 1)[1]) + 1 if rng else 0
                failures = 0
                log(f"YouTube upload {offset * 100 // size}%")
                continue
            if resp is not None and resp.status_code not in RETRY_STATUS:
                raise YouTubeError(f"upload failed: {why}")
            failures += 1
            if failures > 8:
                raise YouTubeError(f"upload failed after retries: {why}")
            delay = min(60, 2 ** failures)
            log(f"YouTube upload interrupted ({why}); resuming in {delay}s")
            sleep(delay)
            # ask the server how much it already has
            try:
                st = http.put(session_url, headers={**headers, "Content-Range": f"bytes */{size}"})
                if st.status_code in (200, 201):
                    return st.json()
                if st.status_code == 308:
                    rng = st.headers.get("range")
                    offset = int(rng.rsplit("-", 1)[1]) + 1 if rng else 0
            except httpx.HTTPError:
                pass


THIS_VIDEO = "{this}"  # stands for the video being uploaded in meta["playlistOrder"]


def sort_playlist(http: httpx.Client, headers: dict, playlist: str, order: list[str]) -> None:
    """Moves the playlist's videos into the order of ``order`` (video ids, first = top). Videos
    that are not in ``order`` stay below them, in their current order. Needs the playlist's
    ordering to be manual (YouTube refuses moves in an automatically sorted playlist)."""
    items: list[dict] = []
    token = None
    for _ in range(20):
        params = {"part": "snippet", "playlistId": playlist, "maxResults": "50"}
        if token:
            params["pageToken"] = token
        r = http.get(f"{API}/playlistItems", params=params, headers=headers)
        if r.status_code != 200:
            raise YouTubeError(f"could not read the playlist: {_err(r)}")
        data = r.json()
        items += data.get("items") or []
        token = data.get("nextPageToken")
        if not token:
            break
    rank = {v: i for i, v in enumerate(order)}
    vid_of = lambda it: ((it.get("snippet") or {}).get("resourceId") or {}).get("videoId", "")
    current = list(items)
    wanted = sorted(items, key=lambda it: (0, rank[vid_of(it)]) if vid_of(it) in rank else (1, current.index(it)))
    for pos, it in enumerate(wanted):
        if current.index(it) == pos:
            continue
        r = http.put(f"{API}/playlistItems", params={"part": "snippet"}, headers=headers,
                     json={"id": it["id"], "snippet": {"playlistId": playlist, "position": pos,
                                                       "resourceId": {"kind": "youtube#video", "videoId": vid_of(it)}}})
        if r.status_code != 200:
            raise YouTubeError(f"could not move a video in the playlist: {_err(r)} (set the playlist's "
                               "ordering to Manual in YouTube Studio)")
        current.remove(it)
        current.insert(pos, it)


def ensure_playlist(http: httpx.Client, headers: dict, title: str, description: str = "",
                    privacy: str = "public") -> str:
    """Id of the channel's playlist with this title; creates it when missing."""
    title = _clean(title)[:150]
    token = None
    for _ in range(20):  # up to 1000 playlists
        params = {"part": "snippet", "mine": "true", "maxResults": "50"}
        if token:
            params["pageToken"] = token
        r = http.get(f"{API}/playlists", params=params, headers=headers)
        if r.status_code != 200:
            raise YouTubeError(f"could not list playlists: {_err(r)}")
        data = r.json()
        for item in data.get("items") or []:
            if (item.get("snippet") or {}).get("title", "").strip().lower() == title.lower():
                return item["id"]
        token = data.get("nextPageToken")
        if not token:
            break
    r = http.post(f"{API}/playlists", params={"part": "snippet,status"}, headers=headers,
                  json={"snippet": {"title": title, "description": _clean(description)[:4900]},
                        "status": {"privacyStatus": privacy}})
    if r.status_code != 200:
        raise YouTubeError(f"could not create playlist '{title}': {_err(r)}")
    return r.json()["id"]


def upload(video: Path, thumbnail: Path | None, meta: dict, settings: dict, *,
           log: Callable[[str], None] = print, sleep: Callable[[float], None] = time.sleep,
           client: httpx.Client | None = None) -> dict:
    """Returns {"id", "url", "privacy", "publishAt" (None unless scheduled), "warnings"}."""
    if not configured():
        raise YouTubeError("YouTube secrets are not set (YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_REFRESH_TOKEN)")
    own = client is None
    http = client or httpx.Client(timeout=httpx.Timeout(120, connect=30))
    warnings: list[str] = []
    try:
        headers = {"Authorization": f"Bearer {access_token(http)}"}
        _check_channel(http, headers, settings.get("channelId"))
        body = build_body(meta, settings)
        size = video.stat().st_size
        params = {"uploadType": "resumable", "part": "snippet,status",
                  # "Publish to subscriptions feed and notify subscribers" in YouTube Studio
                  "notifySubscribers": "true" if settings.get("notifySubscribers", True) else "false"}
        resp = http.post(f"{UPLOAD}/videos", params=params,
                         headers={**headers, "X-Upload-Content-Type": "video/mp4", "X-Upload-Content-Length": str(size)},
                         json=body)
        if resp.status_code != 200 or "location" not in resp.headers:
            raise YouTubeError(f"could not start the upload: {_err(resp)}")
        log(f"Uploading {video.name} ({size / 1e6:.1f} MB) to YouTube")
        result = _upload_file(http, resp.headers["location"], video, headers, log, sleep)
        vid = result["id"]
        privacy = (result.get("status") or {}).get("privacyStatus", body["status"]["privacyStatus"])
        publish_at = (result.get("status") or {}).get("publishAt")
        if privacy != body["status"]["privacyStatus"]:
            warnings.append(f"YouTube set the video to '{privacy}' (unaudited API projects can only upload private videos)")
        if body["status"].get("publishAt") and not publish_at:
            warnings.append(f"YouTube did not keep the publish time {body['status']['publishAt']}: the video stays "
                            "private until you publish it in YouTube Studio")
        if thumbnail and thumbnail.exists():
            t = http.post(f"{UPLOAD}/thumbnails/set", params={"videoId": vid},
                          headers={**headers, "Content-Type": "image/jpeg" if thumbnail.suffix.lower() in (".jpg", ".jpeg") else "image/png"}, content=thumbnail.read_bytes())
            if t.status_code != 200:
                warnings.append(f"thumbnail not set: {_err(t)} (custom thumbnails need a phone-verified channel)")
        playlist = settings.get("playlistId")
        if meta.get("playlistTitle"):  # course playlist, found by title or created
            try:
                playlist = ensure_playlist(http, headers, meta["playlistTitle"], meta.get("playlistDescription") or "",
                                           settings.get("playlistPrivacy") or "public")
            except YouTubeError as exc:
                warnings.append(f"course playlist: {exc}")
                playlist = None
        if playlist:
            p = http.post(f"{API}/playlistItems", params={"part": "snippet"}, headers=headers,
                          json={"snippet": {"playlistId": playlist, "resourceId": {"kind": "youtube#video", "videoId": vid}}})
            if p.status_code != 200:
                warnings.append(f"not added to playlist: {_err(p)}")
            elif meta.get("playlistOrder"):  # put the course's lessons in scheme order (lesson 1 at the top)
                order = [vid if v == THIS_VIDEO else v for v in meta["playlistOrder"]]
                try:
                    sort_playlist(http, headers, playlist, order)
                except YouTubeError as exc:
                    warnings.append(f"playlist order: {exc}")
        return {"id": vid, "url": f"https://youtu.be/{vid}", "privacy": privacy, "publishAt": publish_at,
                "warnings": warnings}
    finally:
        if own:
            http.close()
