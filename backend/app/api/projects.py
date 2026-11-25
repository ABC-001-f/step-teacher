"""Projects: CRUD, saving scripts, history and importing AI / steps scripts."""
from __future__ import annotations

import copy

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from .. import db, merge, storage
from ..images import localize_images
from ..normalize import JsonExtractError, ValidationReport, extract_json, normalize_raw, validate
from ..steps_parser import looks_like_json, looks_like_steps, steps_to_script
from ..util import dump_script

router = APIRouter(prefix="/api/projects")


class CreateBody(BaseModel):
    name: str = "Untitled lesson"
    templateId: str | None = None


class ScriptBody(BaseModel):
    script: dict


class RenameBody(BaseModel):
    name: str


class DuplicateBody(BaseModel):
    name: str | None = None


class RestoreBody(BaseModel):
    file: str


class ImportBody(BaseModel):
    text: str
    mode: str = "replace"
    sceneId: str | None = None


def _invalid(report: ValidationReport) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": report.to_dict()})


@router.get("")
def list_projects():
    return storage.list_projects()


@router.post("")
def create_project(body: CreateBody):
    detail = storage.create_project(body.name, body.templateId)
    db.touch_recent(detail["meta"]["id"])
    return detail


@router.get("/{project_id}")
def get_project(project_id: str):
    detail = storage.get_project(project_id)
    db.touch_recent(project_id)
    return detail


def validate_localize_save(project_id: str, data: dict, force_snapshot: bool = False) -> tuple[ValidationReport, dict | None]:
    report = validate(data)
    if not report.ok:
        return report, None
    script = report.model
    report.warnings.extend(localize_images(script, project_id))
    out = dump_script(script)
    storage.save_script(project_id, out, force_snapshot=force_snapshot)
    report.script = out
    return report, out


@router.put("/{project_id}/script")
def save_script(project_id: str, body: ScriptBody):
    storage.project_dir(project_id)
    report, out = validate_localize_save(project_id, body.script)
    if out is None:
        return _invalid(report)
    return {"ok": True, "script": out, "warnings": report.warnings}


@router.patch("/{project_id}")
def rename(project_id: str, body: RenameBody):
    return storage.rename_project(project_id, body.name)


@router.post("/{project_id}/duplicate")
def duplicate(project_id: str, body: DuplicateBody | None = None):
    return storage.duplicate_project(project_id, body.name if body else None)


@router.delete("/{project_id}")
def delete(project_id: str):
    storage.delete_project(project_id)
    db.forget_recent(project_id)
    return {"ok": True}


@router.get("/{project_id}/history")
def history(project_id: str):
    return storage.list_history(project_id)


@router.post("/{project_id}/history/restore")
def restore(project_id: str, body: RestoreBody):
    return storage.restore_history(project_id, body.file)


@router.post("/{project_id}/import")
def import_script(project_id: str, body: ImportBody):
    if body.mode not in ("replace", "append", "scene"):
        raise HTTPException(400, "mode must be 'replace', 'append' or 'scene'")
    if body.mode == "scene" and not body.sceneId:
        raise HTTPException(400, "sceneId is required for mode 'scene'")
    old, _ = storage.load_script(project_id)

    def fail(report: ValidationReport):
        return {"report": report.to_dict(), "script": old}

    # Parse: the plain steps format when it clearly is one (it may contain [colour] tags and
    # LaTeX braces), otherwise lenient JSON (which tolerates prose around the JSON).
    steps_report = None
    if looks_like_steps(body.text):
        steps_report = steps_to_script(body.text)
        if not steps_report.ok:
            return fail(steps_report)
        raw = steps_report.script
    else:
        try:
            raw = extract_json(body.text)
        except JsonExtractError as exc:
            if "{" in (body.text or "") or looks_like_json(body.text):
                path = f"line {exc.line}, column {exc.col}" if exc.line is not None else "(json)"
                return fail(ValidationReport(ok=False, errors=[{"path": path, "message": str(exc)}]))
            steps_report = steps_to_script(body.text)
            if not steps_report.ok:
                return fail(steps_report)
            raw = steps_report.script

    warnings: list[str] = []
    if body.mode in ("replace", "append"):
        new_report = steps_report or validate(raw)
        if not new_report.ok:
            return fail(new_report)
        warnings.extend(new_report.warnings)
        imported = new_report.script
        try:
            merged, mw = merge.merge(old, imported, body.mode)
        except (ValueError, KeyError) as exc:
            raise HTTPException(400, str(exc)) from None
        original_scene = None
    else:
        data, nw, nerr = normalize_raw(raw)
        warnings.extend(nw)
        if nerr:
            return fail(ValidationReport(ok=False, errors=nerr, warnings=warnings))
        try:
            scene = merge.extract_scene(data, body.sceneId)
            merged, mw = merge.merge_scene(old, scene, body.sceneId)
        except KeyError as exc:
            raise HTTPException(404, str(exc.args[0] if exc.args else exc)) from None
        except ValueError as exc:
            return fail(ValidationReport(ok=False, errors=[{"path": "(scene)", "message": str(exc)}], warnings=warnings))
        imported = None
        original_scene = copy.deepcopy(scene)
    warnings.extend(mw)

    report, out = validate_localize_save(project_id, merged, force_snapshot=True)
    report.warnings = warnings + [w for w in report.warnings if w not in warnings]
    if out is None:
        return fail(report)
    if imported is not None:
        storage.save_original(project_id, imported)
    else:
        storage.save_original(project_id, original_scene, scene_id=body.sceneId)
    return {"report": report.to_dict(), "script": out}
