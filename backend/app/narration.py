"""Per-event narration audio: generation (free TTS), upload, removal and previews."""
from __future__ import annotations

import asyncio
import hashlib
import re
import time
from pathlib import Path

from . import config, db, storage
from .audio import AUDIO_EXTS, AudioError, measure_duration
from .schema import Narration, Script, iter_events
from .timing import retime_script
from .tts import TTSError, apply_pronunciations, asynthesize_with_fallback
from .util import dump_script

CONCURRENCY = 4
PREVIEW_KEEP = 60


class NarrationError(ValueError):
    pass


def _safe_id(event_id: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "_", event_id)[:60]


def source_hash(engine: str, voice: str, rate: int, spoken: str) -> str:
    return hashlib.sha1(f"{engine}|{voice}|{rate}|{spoken}".encode("utf-8")).hexdigest()


def _settings_for(script: Script, n: Narration) -> tuple[str, str, int]:
    engine = (n.engine or script.defaults.engine or "edge").lower()
    voice = n.voice or script.defaults.voice or ""
    rate = n.rate if n.rate is not None else script.defaults.rate
    return engine, voice, int(rate or 0)


def _find_event(script: Script, event_id: str):
    for sc in script.scenes:
        for ev in iter_events(sc.events):
            if ev.id == event_id:
                return ev
    return None


def _remove_audio(project_dir: Path, rel: str | None, keep: str | None = None) -> None:
    if not rel or rel == keep:
        return
    if not rel.replace("\\", "/").startswith("audio/"):
        return  # only files we manage
    from .util import resolve_inside

    p = resolve_inside(project_dir, rel)
    if p and p.exists():
        try:
            p.unlink()
        except OSError:
            pass


async def _generate(project_id: str, event_ids: list[str] | None, force: bool) -> dict:
    pdir = storage.project_dir(project_id)
    data, _ = storage.load_script(project_id)
    script = Script.model_validate(data)
    pron = db.pronunciations()
    wanted = set(event_ids) if event_ids else None

    jobs = []
    skipped = 0
    for sc in script.scenes:
        for ev in iter_events(sc.events):
            n = ev.narration
            if n is None or not n.text.strip():
                continue
            if wanted is not None and ev.id not in wanted:
                continue
            if n.imported:
                skipped += 1
                continue
            engine, voice, rate = _settings_for(script, n)
            spoken = apply_pronunciations(n.text.strip(), pron)
            h = source_hash(engine, voice, rate, spoken)
            exists = bool(n.audio) and (pdir / n.audio).exists()
            if not force and exists and n.sourceHash == h and n.audioDuration:
                skipped += 1
                continue
            jobs.append((ev.id, n.text, engine, voice, rate, spoken, h))

    sem = asyncio.Semaphore(CONCURRENCY)
    results: dict[str, dict] = {}
    failed: list[dict] = []
    notes: list[str] = []

    async def run(job):
        eid, text, engine, voice, rate, spoken, h = job
        async with sem:
            out = pdir / "audio" / f"{_safe_id(eid)}_{h[:8]}"
            try:
                path, used, note = await asynthesize_with_fallback(engine, spoken, out, voice, rate)
                duration = await asyncio.to_thread(measure_duration, path)
            except (TTSError, AudioError, OSError) as exc:
                failed.append({"id": eid, "error": str(exc)})
                return
            if note:
                notes.append(f"{eid}: {note}")
                # record the hash of what was really used so a later run (online) upgrades it
                h = source_hash(used, "", rate, spoken)
            results[eid] = {
                "audio": path.relative_to(pdir).as_posix(),
                "audioDuration": duration,
                "sourceHash": h,
                "text": text,
            }

    await asyncio.gather(*(run(j) for j in jobs))

    # Apply onto the *current* script (the editor may have saved meanwhile).
    with storage.project_lock(project_id):
        data, _ = storage.load_script(project_id)
        current = Script.model_validate(data)
        for eid, r in results.items():
            ev = _find_event(current, eid)
            if ev is None or ev.narration is None or ev.narration.text != r["text"]:
                # event deleted or text changed meanwhile: discard the new file
                _remove_audio(pdir, r["audio"])
                continue
            old = ev.narration.audio
            if not ev.narration.imported:
                _remove_audio(pdir, old, keep=r["audio"])
            ev.narration.audio = r["audio"]
            ev.narration.audioDuration = r["audioDuration"]
            ev.narration.sourceHash = r["sourceHash"]
            ev.narration.imported = False
        retime_script(current)
        out = dump_script(current)
        storage.save_script(project_id, out)
    return {"script": out, "generated": len(results), "skipped": skipped, "failed": failed, "notes": notes}


def generate(project_id: str, event_ids: list[str] | None = None, force: bool = False) -> dict:
    from .tts.edge import _run

    return _run(_generate(project_id, event_ids, force))


async def agenerate(project_id: str, event_ids: list[str] | None = None, force: bool = False) -> dict:
    return await _generate(project_id, event_ids, force)


def import_audio(project_id: str, event_id: str, filename: str, content: bytes) -> dict:
    ext = Path(filename or "").suffix.lower()
    if ext not in AUDIO_EXTS:
        raise NarrationError(f"unsupported audio type {ext or '(none)'}; use one of {', '.join(sorted(AUDIO_EXTS))}")
    if not content:
        raise NarrationError("the uploaded file is empty")
    pdir = storage.project_dir(project_id)
    with storage.project_lock(project_id):
        data, _ = storage.load_script(project_id)
        script = Script.model_validate(data)
        ev = _find_event(script, event_id)
        if ev is None:
            raise NarrationError(f"event {event_id!r} not found")
        h = hashlib.sha1(content).hexdigest()[:8]
        rel = f"audio/{_safe_id(event_id)}_upload_{h}{ext}"
        path = pdir / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
        try:
            duration = measure_duration(path)
        except AudioError as exc:
            path.unlink(missing_ok=True)
            raise NarrationError(str(exc)) from None
        if ev.narration is None:
            ev.narration = Narration(text="")
        _remove_audio(pdir, ev.narration.audio, keep=rel)
        ev.narration.audio = rel
        ev.narration.audioDuration = duration
        ev.narration.imported = True
        ev.narration.sourceHash = None
        retime_script(script)
        out = dump_script(script)
        storage.save_script(project_id, out)
    return {"script": out}


def remove_audio(project_id: str, event_id: str) -> dict:
    pdir = storage.project_dir(project_id)
    with storage.project_lock(project_id):
        data, _ = storage.load_script(project_id)
        script = Script.model_validate(data)
        ev = _find_event(script, event_id)
        if ev is None:
            raise NarrationError(f"event {event_id!r} not found")
        if ev.narration is not None:
            _remove_audio(pdir, ev.narration.audio)
            ev.narration.audio = None
            ev.narration.audioDuration = None
            ev.narration.sourceHash = None
            ev.narration.imported = False
        retime_script(script)
        out = dump_script(script)
        storage.save_script(project_id, out)
    return {"script": out}


def _prune_previews(folder: Path) -> None:
    files = sorted((p for p in folder.iterdir() if p.is_file()), key=lambda p: p.stat().st_mtime, reverse=True)
    for p in files[PREVIEW_KEEP:]:
        try:
            p.unlink()
        except OSError:
            pass


def preview(text: str, engine: str | None = None, voice: str | None = None, rate: int | None = None) -> dict:
    text = (text or "").strip()
    if not text:
        raise NarrationError("text is empty")
    if len(text) > 5000:
        raise NarrationError("preview text is too long (max 5000 characters)")
    settings = db.get_settings()
    defaults = settings["defaults"]
    engine = (engine or defaults.get("engine") or "edge").lower()
    voice = voice or defaults.get("voice") or ""
    rate = int(rate if rate is not None else defaults.get("rate", 0))
    spoken = apply_pronunciations(text, settings["pronunciations"])
    h = source_hash(engine, voice, rate, spoken)
    folder = config.settings.data_dir / "previews"
    folder.mkdir(parents=True, exist_ok=True)
    from .tts import get_engine

    for ext in (get_engine(engine).ext,):
        cached = folder / f"{h[:16]}{ext}"
        if cached.exists() and cached.stat().st_size > 0:
            cached.touch()
            return {"url": f"/previews/{cached.name}", "duration": measure_duration(cached), "engine": engine, "note": None}
    from .tts import synthesize_with_fallback

    path, used, note = synthesize_with_fallback(engine, spoken, folder / h[:16], voice, rate)
    duration = measure_duration(path)
    _prune_previews(folder)
    return {"url": f"/previews/{path.name}", "duration": duration, "engine": used, "note": note, "time": time.time()}
