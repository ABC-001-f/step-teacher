"""Script validation, steps format and prompt builders (no AI calls)."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from .. import prompts
from ..normalize import validate
from ..steps_parser import steps_to_script

router = APIRouter(prefix="/api")


class ValidateBody(BaseModel):
    text: str | None = None
    script: dict | list | None = None


class StepsBody(BaseModel):
    text: str
    title: str | None = None


class LessonPromptBody(BaseModel):
    topic: str
    level: str | None = None
    sceneCount: int | None = None
    notes: str | None = None
    aspect: str | None = None


class ScenePromptBody(BaseModel):
    script: dict
    sceneId: str
    instruction: str = ""


class FixPromptBody(BaseModel):
    text: str
    errors: list = []


class YoutubePromptBody(BaseModel):
    script: dict


@router.post("/script/validate")
def validate_script(body: ValidateBody):
    if body.script is not None:
        return validate(body.script).to_dict()
    if body.text is not None:
        return validate(body.text).to_dict()
    raise HTTPException(400, "send either 'text' or 'script'")


@router.post("/script/from-steps")
def from_steps(body: StepsBody):
    return steps_to_script(body.text, body.title).to_dict()


@router.post("/prompt/lesson")
def lesson_prompt(body: LessonPromptBody):
    if body.sceneCount is not None and not 1 <= body.sceneCount <= 40:
        raise HTTPException(400, "sceneCount must be between 1 and 40")
    return {"prompt": prompts.lesson_prompt(body.topic, body.level, body.sceneCount, body.notes, body.aspect)}


@router.post("/prompt/scene")
def scene_prompt(body: ScenePromptBody):
    try:
        return {"prompt": prompts.scene_prompt(body.script, body.sceneId, body.instruction)}
    except KeyError as exc:
        raise HTTPException(404, str(exc.args[0] if exc.args else exc)) from None


@router.post("/prompt/fix")
def fix_prompt(body: FixPromptBody):
    return {"prompt": prompts.fix_prompt(body.text, body.errors)}


@router.post("/prompt/youtube")
def youtube_prompt(body: YoutubePromptBody):
    return {"prompt": prompts.youtube_prompt(body.script)}
