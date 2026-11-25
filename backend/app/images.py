"""Online images: Wikimedia Commons search, downloading into a project, localizing scripts."""
from __future__ import annotations

import hashlib
import html
import mimetypes
import re
from pathlib import Path
from urllib.parse import unquote, urlparse

import httpx

from . import storage
from .schema import Script, iter_events
from .util import safe_filename

USER_AGENT = "StepTeacher/0.1 (educational video tool)"
COMMONS_API = "https://commons.wikimedia.org/w/api.php"
MAX_BYTES = 25 * 1024 * 1024
TIMEOUT = httpx.Timeout(20.0, connect=10.0)

_EXT_BY_TYPE = {
    "image/png": ".png", "image/jpeg": ".jpg", "image/jpg": ".jpg", "image/gif": ".gif", "image/webp": ".webp",
    "image/svg+xml": ".svg", "image/bmp": ".bmp", "image/avif": ".avif", "image/tiff": ".tif",
}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".avif", ".tif", ".tiff"}


class ImageError(ValueError):
    pass


def _strip_html(s: str | None) -> str:
    if not s:
        return ""
    return html.unescape(re.sub(r"<[^>]+>", "", s)).strip()


def search_wikimedia(q: str, limit: int = 20) -> list[dict]:
    q = (q or "").strip()
    if not q:
        return []
    limit = max(1, min(int(limit or 20), 50))
    params = {
        "action": "query", "format": "json", "formatversion": "2",
        "generator": "search", "gsrsearch": f"{q} filetype:bitmap|drawing", "gsrnamespace": "6", "gsrlimit": str(limit),
        "prop": "imageinfo", "iiprop": "url|size|extmetadata|mime", "iiurlwidth": "400",
    }
    try:
        with httpx.Client(timeout=TIMEOUT, headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
            r = client.get(COMMONS_API, params=params)
            r.raise_for_status()
            data = r.json()
    except httpx.HTTPError as exc:
        raise ImageError(f"Wikimedia search failed: {exc}") from None
    except ValueError:
        raise ImageError("Wikimedia returned an invalid response") from None
    pages = (data.get("query") or {}).get("pages") or []
    if isinstance(pages, dict):
        pages = list(pages.values())
    pages.sort(key=lambda p: p.get("index", 0))
    out = []
    for p in pages:
        infos = p.get("imageinfo") or []
        if not infos:
            continue
        ii = infos[0]
        if not str(ii.get("mime", "image/")).startswith("image/"):
            continue
        meta = ii.get("extmetadata") or {}
        artist = _strip_html((meta.get("Artist") or {}).get("value"))
        lic = _strip_html((meta.get("LicenseShortName") or {}).get("value"))
        credit_src = _strip_html((meta.get("Credit") or {}).get("value"))
        credit = ", ".join(x for x in (artist or credit_src, lic, "via Wikimedia Commons") if x)
        out.append(
            {
                "title": re.sub(r"^File:", "", p.get("title", "")),
                "thumbUrl": ii.get("thumburl") or ii.get("url"),
                "url": ii.get("url"),
                "width": ii.get("width"),
                "height": ii.get("height"),
                "credit": credit,
                "license": lic,
                "pageUrl": ii.get("descriptionurl"),
            }
        )
    return out


def _ext_for(url: str, content_type: str) -> str:
    ct = content_type.split(";")[0].strip().lower()
    path_ext = Path(unquote(urlparse(url).path)).suffix.lower()
    if path_ext in IMAGE_EXTS:
        return ".jpg" if path_ext == ".jpeg" else path_ext
    return _EXT_BY_TYPE.get(ct) or mimetypes.guess_extension(ct) or ".img"


def download_image(url: str, project_id: str) -> dict:
    """Download an online image into ``images/``. Returns {path, url, contentType, size}."""
    parsed = urlparse(url or "")
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ImageError("only http(s) image URLs can be downloaded")
    pdir = storage.project_dir(project_id)
    try:
        with httpx.Client(timeout=TIMEOUT, headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
            with client.stream("GET", url) as r:
                if r.status_code >= 400:
                    raise ImageError(f"download failed: HTTP {r.status_code}")
                ctype = r.headers.get("content-type", "")
                if not ctype.lower().startswith("image/"):
                    raise ImageError(f"the URL is not an image (content-type {ctype or 'unknown'})")
                declared = r.headers.get("content-length")
                if declared and declared.isdigit() and int(declared) > MAX_BYTES:
                    raise ImageError("image is larger than 25 MB")
                chunks = []
                total = 0
                for chunk in r.iter_bytes():
                    total += len(chunk)
                    if total > MAX_BYTES:
                        raise ImageError("image is larger than 25 MB")
                    chunks.append(chunk)
    except httpx.HTTPError as exc:
        raise ImageError(f"download failed: {exc}") from None
    content = b"".join(chunks)
    if not content:
        raise ImageError("downloaded image is empty")
    digest = hashlib.sha1(content).hexdigest()[:10]
    ext = _ext_for(url, ctype)
    stem = safe_filename(Path(unquote(parsed.path)).stem or "image", 50).rsplit(".", 1)[0]
    rel = f"images/{stem}_{digest}{ext}"
    target = pdir / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists():
        target.write_bytes(content)
    return {"path": rel, "url": f"/files/{project_id}/{rel}", "contentType": ctype.split(";")[0], "size": len(content)}


def localize_images(script: Script, project_id: str) -> list[str]:
    """Download every http(s) image ``src`` into the project; keeps ``sourceUrl``.

    Mutates ``script`` in place; failures leave the URL and produce a warning."""
    warnings: list[str] = []
    cache: dict[str, str] = {}
    for sc in script.scenes:
        for ev in iter_events(sc.events):
            if ev.type != "image" or not re.match(r"^https?://", ev.src or "", re.I):
                continue
            url = ev.src
            try:
                if url not in cache:
                    cache[url] = download_image(url, project_id)["path"]
                ev.sourceUrl = ev.sourceUrl or url
                ev.src = cache[url]
            except (ImageError, OSError) as exc:
                warnings.append(f"image {ev.id!r}: could not download {url} ({exc}); the online URL is kept")
    return warnings


def guess_kind(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    if ext in IMAGE_EXTS:
        return "image"
    from .audio import AUDIO_EXTS

    if ext in AUDIO_EXTS:
        return "audio"
    return "other"
