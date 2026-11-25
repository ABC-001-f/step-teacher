"""Video / thumbnail rendering jobs."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from ..render import manager

router = APIRouter(prefix="/api")


class RenderBody(BaseModel):
    kind: Literal["video", "still"] = "video"
    width: int = 1920
    height: int = 1080
    fps: int = 30
    frame: int | None = None
    crf: int | None = None


@router.post("/projects/{project_id}/render")
def start_render(project_id: str, body: RenderBody):
    job = manager.submit(project_id, body.kind, body.width, body.height, body.fps, body.frame, body.crf)
    return {"jobId": job.id, "warnings": job.warnings}


@router.get("/render")
def list_jobs(projectId: str | None = None):
    return [j.to_dict() for j in manager.list(projectId)]


@router.get("/render/{job_id}")
def get_job(job_id: str):
    job = manager.get(job_id)
    if job is None:
        raise HTTPException(404, "render job not found")
    return job.to_dict()


@router.post("/render/{job_id}/cancel")
def cancel(job_id: str):
    try:
        return manager.cancel(job_id).to_dict()
    except KeyError:
        raise HTTPException(404, "render job not found") from None
