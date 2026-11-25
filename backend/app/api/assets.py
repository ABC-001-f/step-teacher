"""Project assets and online image search."""
from __future__ import annotations

import hashlib

from fastapi import APIRouter, File, HTTPException, UploadFile
from pydantic import BaseModel

from .. import images, storage
from ..util import safe_filename

router = APIRouter(prefix="/api")

MAX_UPLOAD = 200 * 1024 * 1024
LISTED_DIRS = ("images", "audio", "assets", "exports", "thumbnails")


class FromUrlBody(BaseModel):
    url: str


@router.get("/projects/{project_id}/assets")
def list_assets(project_id: str):
    pdir = storage.project_dir(project_id)
    out = []
    for sub in LISTED_DIRS:
        d = pdir / sub
        if not d.exists():
            continue
        for p in sorted(d.rglob("*")):
            if not p.is_file() or any(part.startswith(".") for part in p.relative_to(pdir).parts) or p.suffix == ".tmp":
                continue
            rel = p.relative_to(pdir).as_posix()
            out.append({"path": rel, "kind": images.guess_kind(p.name), "size": p.stat().st_size,
                        "url": f"/files/{project_id}/{rel}"})
    return out


@router.post("/projects/{project_id}/assets")
async def upload_asset(project_id: str, file: UploadFile = File(...)):
    pdir = storage.project_dir(project_id)
    name = safe_filename(file.filename or "file")
    kind = images.guess_kind(name)
    if kind == "other":
        raise HTTPException(400, "only image or audio files can be uploaded")
    content = await file.read(MAX_UPLOAD + 1)
    if len(content) > MAX_UPLOAD:
        raise HTTPException(413, "file is larger than 200 MB")
    if not content:
        raise HTTPException(400, "the uploaded file is empty")
    folder = pdir / ("images" if kind == "image" else "assets")
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / name
    if target.exists() and target.read_bytes() != content:
        stem, _, ext = name.rpartition(".")
        target = folder / f"{stem}_{hashlib.sha1(content).hexdigest()[:8]}.{ext}"
    target.write_bytes(content)
    rel = target.relative_to(pdir).as_posix()
    return {"path": rel, "url": f"/files/{project_id}/{rel}"}


@router.post("/projects/{project_id}/assets/from-url")
def asset_from_url(project_id: str, body: FromUrlBody):
    storage.project_dir(project_id)
    res = images.download_image(body.url, project_id)
    return {"path": res["path"], "url": res["url"]}


@router.get("/images/search")
def search(q: str, limit: int = 20):
    return images.search_wikimedia(q, limit)
