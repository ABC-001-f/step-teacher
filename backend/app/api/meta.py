"""Health, schema, templates and fonts."""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from functools import lru_cache

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from .. import __version__, config, fonts, templates
from ..schema import json_schema
from ..tts import list_engines

router = APIRouter()
files_router = APIRouter()


@lru_cache(maxsize=1)
def _node_version() -> str | None:
    node = config.settings.node_bin
    if not shutil.which(node) and not (node and __import__("os").path.exists(node)):
        return None
    try:
        res = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=10,
                             creationflags=0x08000000 if sys.platform == "win32" else 0)
        return res.stdout.strip() or None
    except (OSError, subprocess.TimeoutExpired):
        return None


def _remotion_version() -> str | None:
    studio = config.settings.studio_dir
    try:
        return json.loads((studio / "node_modules" / "remotion" / "package.json").read_text(encoding="utf-8")).get("version")
    except (OSError, ValueError):
        pass
    try:
        deps = json.loads((studio / "package.json").read_text(encoding="utf-8")).get("dependencies", {})
        return deps.get("remotion")
    except (OSError, ValueError):
        return None


@router.get("/api/health")
def health():
    return {
        "ok": True,
        "version": __version__,
        "node": _node_version(),
        "remotion": _remotion_version(),
        "ttsEngines": list_engines(),
    }


@router.get("/api/schema")
def schema():
    return json_schema()


@router.get("/api/templates")
def list_templates():
    return templates.list_templates()


@router.get("/api/templates/{template_id}")
def get_template(template_id: str):
    try:
        return templates.get_template(template_id)
    except KeyError:
        raise HTTPException(404, f"template {template_id!r} not found") from None


@router.get("/api/fonts")
def list_fonts(refresh: bool = False):
    return fonts.list_fonts(refresh)


@files_router.get("/fonts/file/{name}")
def font_file(name: str):
    path = fonts.resolve_font(name)
    if path is None or not path.exists():
        raise HTTPException(404, f"font {name!r} not found")
    return FileResponse(
        path,
        media_type=fonts.media_type(path),
        headers={"Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=86400"},
    )
