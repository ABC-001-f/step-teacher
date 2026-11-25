"""TTS engines/voices/preview and per-event narration audio."""
from __future__ import annotations

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

from .. import narration, storage
from ..tts import get_engine, list_engines

router = APIRouter(prefix="/api")

MAX_UPLOAD = 200 * 1024 * 1024


class PreviewBody(BaseModel):
    text: str
    engine: str | None = None
    voice: str | None = None
    rate: int | None = None


class GenerateBody(BaseModel):
    eventIds: list[str] | None = None
    force: bool = False


@router.get("/tts/engines")
def engines():
    return list_engines()


@router.get("/tts/voices")
def voices(engine: str = "edge", refresh: bool = False):
    eng = get_engine(engine)
    if engine == "edge":
        return eng.list_voices(refresh=refresh)
    return eng.list_voices()


@router.post("/tts/preview")
def preview(body: PreviewBody):
    if body.rate is not None and not -50 <= body.rate <= 100:
        raise HTTPException(400, "rate must be between -50 and 100")
    return narration.preview(body.text, body.engine, body.voice, body.rate)


@router.post("/projects/{project_id}/narration/generate")
async def generate(project_id: str, body: GenerateBody | None = None):
    storage.project_dir(project_id)
    body = body or GenerateBody()
    return await narration.agenerate(project_id, body.eventIds, body.force)


@router.post("/projects/{project_id}/narration/upload")
async def upload(project_id: str, eventId: str = Form(...), file: UploadFile = File(...)):
    storage.project_dir(project_id)
    content = await file.read(MAX_UPLOAD + 1)
    if len(content) > MAX_UPLOAD:
        raise HTTPException(413, "audio file is larger than 200 MB")
    return narration.import_audio(project_id, eventId, file.filename or "audio", content)


@router.delete("/projects/{project_id}/narration/{event_id}")
def delete_audio(project_id: str, event_id: str):
    return narration.remove_audio(project_id, event_id)
