"""Project storage on disk (see ARCHITECTURE.md "Project folder").

All writes are atomic (tmp file + os.replace).  Every save also keeps rolling
snapshots in ``.history/`` (throttled) so a corrupt/missing script.json can be
recovered from the newest valid snapshot.
"""
from __future__ import annotations

import json
import re
import shutil
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from . import config
from .normalize import validate
from .templates import TEMPLATES, get_template
from .util import atomic_write_json, read_json, resolve_inside, short_id, slugify

SNAPSHOT_MIN_INTERVAL = 20.0  # seconds
SNAPSHOT_KEEP = 30
SUBDIRS = ("assets", "audio", "images", "exports", "thumbnails", "scenes", ".history")
_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,80}$")
_HIST_RE = re.compile(r"^script-\d{8}-\d{6}-\d{3}(?:-\d+)?\.json$")

_locks: dict[str, threading.RLock] = {}
_locks_guard = threading.Lock()


class ProjectNotFound(KeyError):
    pass


class StorageError(ValueError):
    pass


def project_lock(project_id: str) -> threading.RLock:
    with _locks_guard:
        return _locks.setdefault(project_id, threading.RLock())


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def projects_root() -> Path:
    root = config.settings.projects_dir
    root.mkdir(parents=True, exist_ok=True)
    return root


def project_dir(project_id: str, must_exist: bool = True) -> Path:
    if not isinstance(project_id, str) or not _ID_RE.match(project_id):
        raise ProjectNotFound(project_id)
    d = projects_root() / project_id
    if must_exist and not (d / "project.json").exists():
        raise ProjectNotFound(project_id)
    return d


def project_file(project_id: str, rel: str) -> Path | None:
    """Resolve a project-relative path safely (None if it escapes the project)."""
    return resolve_inside(project_dir(project_id), rel)


# --------------------------------------------------------------------------- meta


def _read_meta(d: Path) -> dict:
    try:
        meta = read_json(d / "project.json")
        if not isinstance(meta, dict):
            raise ValueError
    except (OSError, ValueError):
        st = d.stat()
        meta = {
            "id": d.name,
            "name": d.name,
            "created": datetime.fromtimestamp(st.st_ctime, timezone.utc).isoformat(timespec="seconds"),
            "updated": now_iso(),
            "thumbnail": None,
        }
        atomic_write_json(d / "project.json", meta)
    meta["id"] = d.name
    return meta


def _write_meta(d: Path, meta: dict) -> None:
    atomic_write_json(d / "project.json", meta)


def _quick_script_info(d: Path) -> tuple[str, float, int]:
    try:
        data = read_json(d / "script.json")
        return str(data.get("title") or ""), float(data.get("duration") or 0), len(data.get("scenes") or [])
    except (OSError, ValueError, AttributeError, TypeError):
        return "", 0.0, 0


def thumbnail_url(project_id: str) -> str | None:
    for name in ("thumb.jpg", "thumb.png"):  # thumb.png: made before thumbnails were JPEGs
        thumb = projects_root() / project_id / "thumbnails" / name
        if thumb.exists():
            return f"/files/{project_id}/thumbnails/{name}?v={int(thumb.stat().st_mtime)}"
    return None


def project_meta(project_id: str) -> dict:
    d = project_dir(project_id)
    meta = _read_meta(d)
    title, duration, count = _quick_script_info(d)
    return {
        "id": project_id,
        "name": meta.get("name") or project_id,
        "title": title or meta.get("name") or project_id,
        "created": meta.get("created"),
        "updated": meta.get("updated"),
        "duration": duration,
        "sceneCount": count,
        "thumbnailUrl": thumbnail_url(project_id),
    }


def list_projects() -> list[dict]:
    out = []
    for d in projects_root().iterdir():
        if d.is_dir() and not d.name.startswith(".") and (d / "project.json").exists() and _ID_RE.match(d.name):
            try:
                out.append(project_meta(d.name))
            except (OSError, ProjectNotFound):
                continue
    out.sort(key=lambda m: m.get("updated") or "", reverse=True)
    return out


# --------------------------------------------------------------------------- create / script io


def _new_id(name: str) -> str:
    base = slugify(name, 40)
    while True:
        pid = f"{base}-{short_id(3)}"
        if not (projects_root() / pid).exists():
            return pid


def create_project(name: str, template_id: str | None = None) -> dict:
    name = (name or "").strip() or "Untitled lesson"
    template_id = template_id or "blank"
    if template_id not in TEMPLATES:
        raise StorageError(f"unknown template {template_id!r}")
    script = get_template(template_id)
    if template_id == "blank":
        script["title"] = name
    pid = _new_id(name)
    d = projects_root() / pid
    d.mkdir(parents=True)
    for sub in SUBDIRS:
        (d / sub).mkdir(exist_ok=True)
    ts = now_iso()
    _write_meta(d, {"id": pid, "name": name, "created": ts, "updated": ts, "thumbnail": None, "template": template_id})
    atomic_write_json(d / "script.json", script)
    snapshot(pid, script, force=True)
    return {"meta": project_meta(pid), "script": script, "recovered": False}


def _history_dir(project_id: str) -> Path:
    d = project_dir(project_id) / ".history"
    d.mkdir(exist_ok=True)
    return d


def _snapshots(project_id: str) -> list[Path]:
    files = [p for p in _history_dir(project_id).glob("script-*.json") if _HIST_RE.match(p.name)]
    files.sort(key=lambda p: p.name, reverse=True)
    return files


def snapshot(project_id: str, script: dict, force: bool = False) -> Path | None:
    with project_lock(project_id):
        snaps = _snapshots(project_id)
        if snaps and not force:
            if time.time() - snaps[0].stat().st_mtime < SNAPSHOT_MIN_INTERVAL:
                return None
        now = datetime.now()
        name = f"script-{now:%Y%m%d-%H%M%S}-{now.microsecond // 1000:03d}.json"
        path = _history_dir(project_id) / name
        i = 1
        while path.exists():
            path = _history_dir(project_id) / name.replace(".json", f"-{i}.json")
            i += 1
        atomic_write_json(path, script)
        for old in _snapshots(project_id)[SNAPSHOT_KEEP:]:
            try:
                old.unlink()
            except OSError:
                pass
        return path


def _load_valid(path: Path) -> dict | None:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return None
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return None
    report = validate(data)
    return report.script if report.ok else None


def load_script(project_id: str) -> tuple[dict, bool]:
    """Return ``(script, recovered)``. Falls back to the newest valid snapshot."""
    d = project_dir(project_id)
    with project_lock(project_id):
        script = _load_valid(d / "script.json")
        if script is not None:
            return script, False
        # keep the broken file for inspection
        broken = d / "script.json"
        if broken.exists():
            try:
                shutil.copy2(broken, d / f"script.corrupt-{datetime.now():%Y%m%d-%H%M%S}.json")
            except OSError:
                pass
        for snap in _snapshots(project_id):
            script = _load_valid(snap)
            if script is not None:
                atomic_write_json(d / "script.json", script)
                return script, True
        script = get_template("blank")
        script["title"] = _read_meta(d).get("name") or "Untitled lesson"
        atomic_write_json(d / "script.json", script)
        return script, True


def get_project(project_id: str) -> dict:
    script, recovered = load_script(project_id)
    return {"meta": project_meta(project_id), "script": script, "recovered": recovered}


def save_script(project_id: str, script: dict, force_snapshot: bool = False) -> dict:
    """Write an already validated script dict atomically and snapshot it."""
    d = project_dir(project_id)
    with project_lock(project_id):
        atomic_write_json(d / "script.json", script)
        meta = _read_meta(d)
        meta["updated"] = now_iso()
        _write_meta(d, meta)
        snapshot(project_id, script, force=force_snapshot)
    return script


def save_original(project_id: str, script: dict, scene_id: str | None = None) -> None:
    d = project_dir(project_id)
    if scene_id is None:
        atomic_write_json(d / "script.original.json", script)
    else:
        safe = re.sub(r"[^A-Za-z0-9_-]", "_", scene_id)
        atomic_write_json(d / "scenes" / f"{safe}.original.json", script)


def update_meta(project_id: str, **fields) -> dict:
    d = project_dir(project_id)
    with project_lock(project_id):
        meta = _read_meta(d)
        meta.update(fields)
        meta["updated"] = now_iso()
        _write_meta(d, meta)
    return project_meta(project_id)


# --------------------------------------------------------------------------- history


def list_history(project_id: str) -> list[dict]:
    out = []
    for p in _snapshots(project_id):
        out.append({"file": p.name, "time": datetime.fromtimestamp(p.stat().st_mtime, timezone.utc).isoformat(timespec="seconds")})
    return out


def restore_history(project_id: str, file: str) -> dict:
    if not isinstance(file, str) or not _HIST_RE.match(file):
        raise StorageError("invalid history file name")
    path = _history_dir(project_id) / file
    if not path.exists():
        raise StorageError(f"history file {file!r} not found")
    script = _load_valid(path)
    if script is None:
        raise StorageError(f"history file {file!r} is not a valid script")
    with project_lock(project_id):
        current = _load_valid(project_dir(project_id) / "script.json")
        if current is not None:
            snapshot(project_id, current, force=True)
        save_script(project_id, script, force_snapshot=True)
    return get_project(project_id)


# --------------------------------------------------------------------------- rename / duplicate / delete


def rename_project(project_id: str, name: str) -> dict:
    name = (name or "").strip()
    if not name:
        raise StorageError("name must not be empty")
    return update_meta(project_id, name=name)


def duplicate_project(project_id: str, name: str | None = None) -> dict:
    src = project_dir(project_id)
    meta = _read_meta(src)
    new_name = (name or "").strip() or f"{meta.get('name') or project_id} (copy)"
    pid = _new_id(new_name)
    dst = projects_root() / pid
    with project_lock(project_id):
        shutil.copytree(src, dst, ignore=shutil.ignore_patterns(".history", "*.tmp"))
    (dst / ".history").mkdir(exist_ok=True)
    for sub in SUBDIRS:
        (dst / sub).mkdir(exist_ok=True)
    ts = now_iso()
    new_meta = dict(meta)
    new_meta.update({"id": pid, "name": new_name, "created": ts, "updated": ts})
    _write_meta(dst, new_meta)
    script, _ = load_script(pid)
    snapshot(pid, script, force=True)
    return project_meta(pid)


def delete_project(project_id: str) -> None:
    src = project_dir(project_id)
    trash = projects_root() / ".trash"
    trash.mkdir(exist_ok=True)
    dst = trash / f"{project_id}-{datetime.now():%Y%m%d-%H%M%S}"
    with project_lock(project_id):
        shutil.move(str(src), str(dst))
