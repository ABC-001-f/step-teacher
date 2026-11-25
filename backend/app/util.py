"""Small shared helpers: atomic file writes, slugs, script (de)serialisation."""
from __future__ import annotations

import json
import os
import re
import secrets
import tempfile
import unicodedata
from pathlib import Path
from typing import Any

from .schema import Script


def dump_script(script: Script) -> dict:
    """Serialise a script the way every API response / file uses it."""
    return script.model_dump(mode="json", by_alias=True, exclude_none=True)


def atomic_write_bytes(path: Path, data: bytes) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        # os.replace can transiently fail on Windows when another process holds the file.
        for attempt in range(5):
            try:
                os.replace(tmp, path)
                break
            except PermissionError:
                if attempt == 4:
                    raise
                import time

                time.sleep(0.05 * (attempt + 1))
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def atomic_write_text(path: Path, text: str) -> None:
    atomic_write_bytes(path, text.encode("utf-8"))


def atomic_write_json(path: Path, data: Any) -> None:
    atomic_write_text(path, json.dumps(data, indent=2, ensure_ascii=False))


def read_json(path: Path) -> Any:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def slugify(text: str, max_len: int = 40) -> str:
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode("ascii")
    text = re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()
    return (text[:max_len].strip("-")) or "lesson"


def short_id(n: int = 3) -> str:
    return secrets.token_hex(n)


def safe_filename(name: str, max_len: int = 80) -> str:
    """A filesystem-safe file name (keeps the extension)."""
    name = Path(name or "file").name
    stem, dot, ext = name.rpartition(".")
    if not dot:
        stem, ext = name, ""
    stem = re.sub(r"[^a-zA-Z0-9_-]+", "_", unicodedata.normalize("NFKD", stem).encode("ascii", "ignore").decode())
    stem = stem.strip("_")[:max_len] or "file"
    ext = re.sub(r"[^a-zA-Z0-9]", "", ext)[:8].lower()
    return f"{stem}.{ext}" if ext else stem


def resolve_inside(root: Path, rel: str) -> Path | None:
    """Resolve ``rel`` under ``root``; None when it escapes the root (path traversal)."""
    try:
        root_r = Path(root).resolve()
        target = (root_r / rel).resolve()
    except (OSError, ValueError):
        return None
    if target == root_r or root_r in target.parents:
        return target
    return None
