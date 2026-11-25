"""FastAPI application: wires the API routers, project files, previews and the built editor."""
from __future__ import annotations

import mimetypes

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from . import __version__, config, storage
from .api import assets, meta, narration as narration_api, projects, render as render_api, script, settings as settings_api
from .api import youtube as youtube_api
from .audio import AudioError
from .db import SettingsError
from .fonts import FontError
from .images import ImageError
from .narration import NarrationError
from .render import RenderError
from .storage import ProjectNotFound, StorageError
from .tts import TTSError
from .util import resolve_inside

mimetypes.add_type("font/ttf", ".ttf")
mimetypes.add_type("font/otf", ".otf")
mimetypes.add_type("audio/mpeg", ".mp3")
mimetypes.add_type("audio/wav", ".wav")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/x-subrip", ".srt")

CORS = {"Access-Control-Allow-Origin": "*"}


def create_app() -> FastAPI:
    config.settings.ensure_dirs()
    app = FastAPI(title="Step Teacher", version=__version__)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # ------------------------------------------------------------------ errors
    def _err(status: int):
        async def handler(_request: Request, exc: Exception):
            msg = str(exc.args[0]) if isinstance(exc, KeyError) and exc.args else str(exc)
            if isinstance(exc, ProjectNotFound):
                msg = f"project {msg!r} not found"
            return JSONResponse(status_code=status, content={"detail": msg})

        return handler

    app.add_exception_handler(ProjectNotFound, _err(404))
    for exc_type in (StorageError, SettingsError, NarrationError, RenderError, FontError, AudioError):
        app.add_exception_handler(exc_type, _err(400))
    app.add_exception_handler(TTSError, _err(502))
    app.add_exception_handler(ImageError, _err(502))

    # ------------------------------------------------------------------ API
    for r in (meta.router, meta.files_router, projects.router, script.router, narration_api.router, assets.router,
              settings_api.router, render_api.router, youtube_api.router):
        app.include_router(r)

    # ------------------------------------------------------------------ files
    @app.get("/files/{project_id}/{path:path}")
    def project_file(project_id: str, path: str):
        pdir = storage.project_dir(project_id)
        target = resolve_inside(pdir, path)
        if target is None or not target.is_file():
            raise HTTPException(404, "file not found")
        if any(part.startswith(".") for part in target.relative_to(pdir.resolve()).parts):
            raise HTTPException(404, "file not found")
        return FileResponse(target, headers=CORS)

    @app.get("/previews/{file}")
    def preview_file(file: str):
        target = resolve_inside(config.settings.data_dir / "previews", file)
        if target is None or not target.is_file():
            raise HTTPException(404, "preview not found")
        return FileResponse(target, headers=CORS)

    # ------------------------------------------------------------------ built editor (SPA)
    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        dist = config.settings.studio_dir / "dist"
        index = dist / "index.html"
        if full_path.startswith(("api/", "files/", "fonts/", "previews/")) or not index.exists():
            raise HTTPException(404, "not found")
        if full_path:
            target = resolve_inside(dist, full_path)
            if target is not None and target.is_file():
                return FileResponse(target)
            if "." in full_path.rsplit("/", 1)[-1]:
                raise HTTPException(404, "not found")  # missing asset: don't answer with HTML
        return FileResponse(index, headers={"Cache-Control": "no-cache"})

    return app


app = create_app()
