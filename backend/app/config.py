"""Application configuration.

All paths can be overridden with environment variables (or a .env file in the
repository root). No API keys are required: lessons are produced by pasting a
script from any external AI, and narration uses free TTS engines.
"""
from __future__ import annotations

import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(REPO_ROOT / ".env")


def _path(env: str, default: Path) -> Path:
    value = os.environ.get(env)
    return Path(value).expanduser().resolve() if value else default


@dataclass(frozen=True)
class Settings:
    repo_root: Path = REPO_ROOT
    projects_dir: Path = field(default_factory=lambda: _path("STEP_TEACHER_PROJECTS", REPO_ROOT / "projects"))
    data_dir: Path = field(default_factory=lambda: _path("STEP_TEACHER_DATA", REPO_ROOT / "data"))
    studio_dir: Path = field(default_factory=lambda: _path("STEP_TEACHER_STUDIO", REPO_ROOT / "studio"))
    host: str = field(default_factory=lambda: os.environ.get("STEP_TEACHER_HOST", "127.0.0.1"))
    port: int = field(default_factory=lambda: int(os.environ.get("STEP_TEACHER_PORT", "8765")))
    font_aliases: str = field(default_factory=lambda: os.environ.get("STEP_TEACHER_FONT_ALIASES", ""))
    node_bin: str = field(default_factory=lambda: os.environ.get("STEP_TEACHER_NODE", shutil.which("node") or "node"))
    fonts_dirs: tuple[Path, ...] = field(
        default_factory=lambda: tuple(
            p
            for p in (
                REPO_ROOT / "fonts",
                Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts",
                Path.home() / "AppData/Local/Microsoft/Windows/Fonts",
                Path("/usr/share/fonts"),
                Path("/Library/Fonts"),
            )
            if p.exists()
        )
    )

    @property
    def base_url(self) -> str:
        return f"http://{self.host}:{self.port}"

    @property
    def db_path(self) -> Path:
        return self.data_dir / "step_teacher.db"

    def ensure_dirs(self) -> None:
        self.projects_dir.mkdir(parents=True, exist_ok=True)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        (self.data_dir / "previews").mkdir(parents=True, exist_ok=True)


settings = Settings()
