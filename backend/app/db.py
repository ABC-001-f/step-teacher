"""SQLite store for app settings (palette, defaults, pronunciations, output) and recent projects."""
from __future__ import annotations

import json
import re
import sqlite3
import threading
import time
from contextlib import contextmanager
from typing import Any

from pydantic import ValidationError

from . import config
from .schema import DEFAULT_PALETTE, Defaults

_lock = threading.RLock()
_HEX = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")
RECENT_LIMIT = 12

DEFAULT_OUTPUT = {"width": 1920, "height": 1080, "fps": 30}


class SettingsError(ValueError):
    pass


@contextmanager
def _conn():
    path = config.settings.db_path
    path.parent.mkdir(parents=True, exist_ok=True)
    with _lock:
        con = sqlite3.connect(str(path), timeout=10)
        try:
            con.execute("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            con.execute("CREATE TABLE IF NOT EXISTS recent (project_id TEXT PRIMARY KEY, opened REAL NOT NULL)")
            yield con
            con.commit()
        finally:
            con.close()


def _get(con, key: str, default: Any) -> Any:
    row = con.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    if not row:
        return default
    try:
        return json.loads(row[0])
    except json.JSONDecodeError:
        return default


def _set(con, key: str, value: Any) -> None:
    con.execute(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, json.dumps(value, ensure_ascii=False)),
    )


def recent_projects() -> list[str]:
    with _conn() as con:
        rows = con.execute("SELECT project_id FROM recent ORDER BY opened DESC LIMIT ?", (RECENT_LIMIT,)).fetchall()
    return [r[0] for r in rows]


def touch_recent(project_id: str) -> None:
    with _conn() as con:
        con.execute(
            "INSERT INTO recent (project_id, opened) VALUES (?, ?) ON CONFLICT(project_id) DO UPDATE SET opened = excluded.opened",
            (project_id, time.time()),
        )
        con.execute(
            "DELETE FROM recent WHERE project_id NOT IN (SELECT project_id FROM recent ORDER BY opened DESC LIMIT ?)",
            (RECENT_LIMIT * 3,),
        )


def forget_recent(project_id: str) -> None:
    with _conn() as con:
        con.execute("DELETE FROM recent WHERE project_id = ?", (project_id,))


def get_settings() -> dict:
    with _conn() as con:
        palette = dict(DEFAULT_PALETTE)
        palette.update(_get(con, "palette", {}))
        defaults = Defaults().model_dump()
        stored = _get(con, "defaults", {})
        if isinstance(stored, dict):
            defaults.update(stored)
        pron = _get(con, "pronunciations", {})
        output = dict(DEFAULT_OUTPUT)
        out_stored = _get(con, "preferredOutput", {})
        if isinstance(out_stored, dict):
            output.update(out_stored)
    return {
        "palette": palette,
        "defaults": defaults,
        "pronunciations": pron if isinstance(pron, dict) else {},
        "preferredOutput": output,
        "recentProjects": recent_projects(),
    }


def update_settings(partial: dict) -> dict:
    """Replace the given top-level keys (validated). Unknown keys raise SettingsError."""
    if not isinstance(partial, dict):
        raise SettingsError("settings must be an object")
    allowed = {"palette", "defaults", "pronunciations", "preferredOutput", "recentProjects"}
    unknown = set(partial) - allowed
    if unknown:
        raise SettingsError(f"unknown settings key(s): {', '.join(sorted(unknown))}")
    updates: dict[str, Any] = {}
    if "palette" in partial:
        pal = partial["palette"]
        if not isinstance(pal, dict):
            raise SettingsError("palette must be an object {name: '#RRGGBB'}")
        clean = {}
        for k, v in pal.items():
            if not isinstance(v, str) or not _HEX.match(v.strip()):
                raise SettingsError(f"palette colour {k!r} must be a hex code like #FFD43B")
            clean[str(k).strip().lower()] = v.strip()
        updates["palette"] = clean
    if "defaults" in partial:
        d = partial["defaults"]
        if not isinstance(d, dict):
            raise SettingsError("defaults must be an object")
        current = get_settings()["defaults"]
        current.update(d)
        try:
            updates["defaults"] = Defaults.model_validate(current).model_dump()
        except ValidationError as exc:
            raise SettingsError("; ".join(f"defaults.{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors())) from None
    if "pronunciations" in partial:
        p = partial["pronunciations"]
        if not isinstance(p, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in p.items()):
            raise SettingsError("pronunciations must be an object {word: spoken}")
        updates["pronunciations"] = {k.strip(): v for k, v in p.items() if k.strip()}
    if "preferredOutput" in partial:
        o = partial["preferredOutput"]
        if not isinstance(o, dict):
            raise SettingsError("preferredOutput must be an object {width, height, fps}")
        merged = dict(DEFAULT_OUTPUT)
        merged.update(o)
        for key, lo, hi in (("width", 64, 7680), ("height", 64, 7680), ("fps", 1, 120)):
            v = merged.get(key)
            if not isinstance(v, int) or isinstance(v, bool) or not lo <= v <= hi:
                raise SettingsError(f"preferredOutput.{key} must be an integer between {lo} and {hi}")
        updates["preferredOutput"] = merged
    with _conn() as con:
        for k, v in updates.items():
            _set(con, k, v)
    return get_settings()


def pronunciations() -> dict[str, str]:
    with _conn() as con:
        p = _get(con, "pronunciations", {})
    return p if isinstance(p, dict) else {}
