"""YouTube metadata and SRT export."""
from __future__ import annotations

from fastapi import APIRouter

from .. import storage, youtube
from ..schema import Script
from ..util import atomic_write_text

router = APIRouter(prefix="/api/projects")


def _script(project_id: str) -> Script:
    data, _ = storage.load_script(project_id)
    return Script.model_validate(data)


@router.get("/{project_id}/youtube")
def youtube_info(project_id: str):
    return youtube.youtube_package(_script(project_id))


@router.post("/{project_id}/youtube/export-srt")
def export_srt(project_id: str):
    script = _script(project_id)
    rel = f"exports/{youtube.srt_filename(script)}"
    path = storage.project_dir(project_id) / rel
    atomic_write_text(path, youtube.build_srt(script))
    return {"path": rel, "url": f"/files/{project_id}/{rel}"}
