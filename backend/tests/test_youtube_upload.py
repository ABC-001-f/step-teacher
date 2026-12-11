"""YouTube uploader against a fake API (no network)."""
import json

import httpx
import pytest

from app import youtube_upload as yu

CHANNEL = "UCl6XE6ZkFexz1RDQ9YaMhfg"


@pytest.fixture(autouse=True)
def creds(monkeypatch):
    monkeypatch.setenv("YOUTUBE_CLIENT_ID", "cid")
    monkeypatch.setenv("YOUTUBE_CLIENT_SECRET", "secret")
    monkeypatch.setenv("YOUTUBE_REFRESH_TOKEN", "refresh")


class FakeYouTube:
    def __init__(self, channel=CHANNEL, drop_first_put=False, force_private=False, thumb_status=200,
                 drop_schedule=False):
        self.drop_schedule = drop_schedule
        self.channel, self.drop, self.force_private, self.thumb_status = channel, drop_first_put, force_private, thumb_status
        self.received = 0
        self.size = None
        self.body = None
        self.calls = []

    def __call__(self, req: httpx.Request) -> httpx.Response:
        path = req.url.path
        self.calls.append((req.method, path))
        if path == "/token":
            assert b"refresh_token=refresh" in req.content
            return httpx.Response(200, json={"access_token": "AT"})
        assert req.headers["authorization"] == "Bearer AT"
        if path == "/youtube/v3/channels":
            return httpx.Response(200, json={"items": [{"id": self.channel, "snippet": {"title": "Step Teacher"}}]})
        if path == "/upload/youtube/v3/videos" and req.method == "POST":
            self.body = json.loads(req.content)
            self.size = int(req.headers["x-upload-content-length"])
            return httpx.Response(200, headers={"location": "https://www.googleapis.com/upload/session/1"})
        if path == "/upload/session/1":
            rng = req.headers["content-range"]
            if rng.startswith("bytes */"):
                hdr = {"range": f"bytes=0-{self.received - 1}"} if self.received else {}
                return httpx.Response(308, headers=hdr)
            if self.drop:
                self.drop = False
                return httpx.Response(503, json={"error": {"message": "backend error"}})
            start = int(rng.split(" ")[1].split("-")[0])
            assert start == self.received
            self.received += len(req.content)
            if self.received < self.size:
                return httpx.Response(308, headers={"range": f"bytes=0-{self.received - 1}"})
            privacy = "private" if self.force_private else self.body["status"]["privacyStatus"]
            status = {"privacyStatus": privacy}
            if self.body["status"].get("publishAt") and not self.drop_schedule:
                status["publishAt"] = self.body["status"]["publishAt"]
            return httpx.Response(200, json={"id": "VID123", "status": status})
        if path == "/upload/youtube/v3/thumbnails/set":
            return httpx.Response(self.thumb_status, json={} if self.thumb_status == 200 else {"error": {"message": "forbidden"}})
        if path == "/youtube/v3/playlistItems":
            return httpx.Response(200, json={})
        return httpx.Response(404, json={"error": {"message": f"unexpected {path}"}})


def _files(tmp_path, size=40 * 1024 * 1024):
    video = tmp_path / "v.mp4"
    video.write_bytes(b"\0" * size)
    thumb = tmp_path / "t.png"
    thumb.write_bytes(b"png")
    return video, thumb


META = {"title": "Solve <2x> + 4 = 10", "description": "Learn it.", "tags": ["algebra", "linear equations", "Algebra"]}
SETTINGS = {"channelId": CHANNEL, "privacy": "public", "extraTags": ["Step Teacher"], "descriptionFooter": "#StepTeacher",
            "playlistId": "PL1", "containsSyntheticMedia": False}


def test_uploads_in_chunks_with_thumbnail_and_playlist(tmp_path):
    fake = FakeYouTube()
    video, thumb = _files(tmp_path)
    res = yu.upload(video, thumb, META, SETTINGS, client=httpx.Client(transport=httpx.MockTransport(fake)),
                    log=lambda _m: None, sleep=lambda _s: None)
    assert res == {"id": "VID123", "url": "https://youtu.be/VID123", "privacy": "public", "publishAt": None, "warnings": []}
    assert fake.received == video.stat().st_size
    sn = fake.body["snippet"]
    assert sn["title"] == "Solve 2x + 4 = 10"  # < > are not allowed by YouTube
    assert sn["description"].endswith("#StepTeacher") and sn["categoryId"] == "27"
    assert sn["tags"] == ["algebra", "linear equations", "Step Teacher"]
    assert fake.body["status"] == {"privacyStatus": "public", "selfDeclaredMadeForKids": False, "embeddable": True,
                                   "containsSyntheticMedia": False}
    assert ("POST", "/upload/youtube/v3/thumbnails/set") in fake.calls
    assert ("POST", "/youtube/v3/playlistItems") in fake.calls


def test_resumes_after_server_error(tmp_path):
    fake = FakeYouTube(drop_first_put=True)
    video, thumb = _files(tmp_path, 1024)
    res = yu.upload(video, None, META, {"channelId": CHANNEL}, client=httpx.Client(transport=httpx.MockTransport(fake)),
                    log=lambda _m: None, sleep=lambda _s: None)
    assert res["id"] == "VID123" and fake.received == 1024


def test_wrong_channel_is_refused(tmp_path):
    fake = FakeYouTube(channel="UCsomeoneelse")
    video, thumb = _files(tmp_path, 10)
    with pytest.raises(yu.YouTubeError, match="not UCl6XE6ZkFexz1RDQ9YaMhfg"):
        yu.upload(video, thumb, META, SETTINGS, client=httpx.Client(transport=httpx.MockTransport(fake)))
    assert not any(p == "/upload/youtube/v3/videos" for _, p in fake.calls)


def test_reports_forced_private_and_thumbnail_problem(tmp_path):
    fake = FakeYouTube(force_private=True, thumb_status=403)
    video, thumb = _files(tmp_path, 10)
    res = yu.upload(video, thumb, META, {"channelId": CHANNEL}, client=httpx.Client(transport=httpx.MockTransport(fake)),
                    log=lambda _m: None)
    assert res["privacy"] == "private"
    assert any("private" in w for w in res["warnings"]) and any("thumbnail" in w for w in res["warnings"])


def test_not_configured(monkeypatch, tmp_path):
    monkeypatch.delenv("YOUTUBE_REFRESH_TOKEN")
    assert not yu.configured()
    with pytest.raises(yu.YouTubeError, match="secrets are not set"):
        yu.upload(tmp_path / "x.mp4", None, {}, {})


def test_scheduled_upload_is_private_with_publish_time(tmp_path):
    fake = FakeYouTube()
    video, _ = _files(tmp_path, 10)
    res = yu.upload(video, None, {**META, "publishAt": "2030-01-01T09:00:00Z"}, SETTINGS,
                    client=httpx.Client(transport=httpx.MockTransport(fake)), log=lambda _m: None)
    assert fake.body["status"]["privacyStatus"] == "private"
    assert fake.body["status"]["publishAt"] == "2030-01-01T09:00:00Z"
    assert res["publishAt"] == "2030-01-01T09:00:00Z" and not res["warnings"]


def test_dropped_publish_time_is_reported(tmp_path):
    fake = FakeYouTube(drop_schedule=True)
    video, _ = _files(tmp_path, 10)
    res = yu.upload(video, None, {**META, "publishAt": "2030-01-01T09:00:00Z"}, SETTINGS,
                    client=httpx.Client(transport=httpx.MockTransport(fake)), log=lambda _m: None)
    assert res["publishAt"] is None and any("publish time" in w for w in res["warnings"])
