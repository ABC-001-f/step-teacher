"""Unattended pipeline: topic -> Gemini lesson script -> narration -> MP4 + thumbnail -> YouTube package.

Run from ``backend/``:  ``python -m app.autopilot [--topic "Solve 2x + 4 = 6"]``

Designed for GitHub Actions (.github/workflows/autopilot.yml) but runs anywhere. Settings live
in ``automation/config.json``; the topic queue in ``automation/topics.txt``; finished runs are
recorded in ``automation/history.json``. Every run (success or failure) writes
``$AUTOPILOT_OUT/summary.json``, which ``automation/notify.py`` turns into the e-mail.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
import traceback
from datetime import datetime, timezone
from pathlib import Path

from . import config

REPO = config.REPO_ROOT
AUTOMATION = REPO / "automation"
OUT = Path(os.environ.get("AUTOPILOT_OUT") or REPO / "autopilot-out").resolve()

DEFAULT_CONFIG = {
    "niche": "all school and university subjects (maths, sciences, computing, economics, languages)",
    "level": "high-school student",
    "sceneCount": None,
    "aspect": "16:9",
    "notes": "",
    "render": {"width": 1920, "height": 1080, "fps": 30, "crf": 20},
    "scriptAttempts": 3,
    "narrationAttempts": 3,
    "renderTimeoutMinutes": 300,
}


def log(msg: str) -> None:
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# --------------------------------------------------------------------------- config / topics
def load_config() -> dict:
    cfg = json.loads(json.dumps(DEFAULT_CONFIG))
    path = AUTOMATION / "config.json"
    if path.exists():
        user = json.loads(path.read_text(encoding="utf-8"))
        for k, v in user.items():
            if isinstance(v, dict) and isinstance(cfg.get(k), dict):
                cfg[k].update(v)
            elif not k.startswith("_"):
                cfg[k] = v
    return cfg


def load_history() -> list[dict]:
    path = AUTOMATION / "history.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except (OSError, ValueError):
        return []


def save_history(entries: list[dict]) -> None:
    path = AUTOMATION / "history.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(entries, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def queued_topics() -> list[str]:
    path = AUTOMATION / "topics.txt"
    if not path.exists():
        return []
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            out.append(line)
    return out


def pick_topic(cfg: dict, history: list[dict]) -> tuple[str, str]:
    """(topic, source). Queue first (skipping done topics and ones that failed twice), else Gemini."""
    from . import gemini

    # a video that was made but failed to upload is not made again (it is in the run's artifacts)
    done = {h["topic"].strip().lower() for h in history
            if h.get("status") in ("success", "upload_failed") and h.get("topic")}
    fails: dict[str, int] = {}
    for h in history:
        if h.get("status") == "failed" and h.get("topic"):
            k = h["topic"].strip().lower()
            fails[k] = fails.get(k, 0) + 1
    for t in queued_topics():
        k = t.lower()
        if k not in done and fails.get(k, 0) < 2:
            return t, "topics.txt"
    past = [h.get("topic") for h in history if h.get("topic")][-150:]
    prompt = (
        "You plan videos for an educational YouTube channel that teaches with step-by-step blackboard lessons.\n"
        f"Channel niche: {cfg['niche']}\nAudience level: {cfg['level']}\n"
        "Suggest ONE new, specific, highly searchable lesson topic that can be taught in 3-10 minutes with "
        "worked examples (e.g. 'How to solve quadratic equations by completing the square').\n"
        "Do NOT repeat or closely overlap these past topics:\n"
        + ("\n".join(f"- {p}" for p in past) if past else "- (none yet)")
        + '\n\nRespond with ONLY JSON: {"topic": "..."}'
    )
    data, _ = gemini.generate_json(prompt, temperature=1.0, log=log)
    topic = str((data or {}).get("topic", "")).strip() if isinstance(data, dict) else ""
    if not topic:
        raise RuntimeError("Gemini did not return a topic")
    return topic, "gemini"


# --------------------------------------------------------------------------- steps
def make_script(topic: str, cfg: dict) -> tuple[dict, str, list[str]]:
    """Ask Gemini for the lesson; on validation errors ask it to fix them. Returns (script, model, warnings)."""
    from . import gemini
    from .normalize import validate
    from .prompts import fix_prompt, lesson_prompt

    prompt = lesson_prompt(topic, cfg.get("level"), cfg.get("sceneCount"), cfg.get("notes"), cfg.get("aspect"))
    last_errors: list = []
    for attempt in range(1, int(cfg["scriptAttempts"]) + 1):
        log(f"Asking Gemini for the lesson script (attempt {attempt})")
        text, model = gemini.generate(prompt, log=log)
        report = validate(text)
        if report.ok and report.script:
            if not report.script.get("topic"):
                report.script["topic"] = topic
            return report.script, model, report.warnings
        last_errors = report.errors
        log(f"Script failed validation ({len(report.errors)} error(s)): "
            + "; ".join(f"{e['path']}: {e['message']}" for e in report.errors[:4]))
        prompt = fix_prompt(text, report.errors)  # next attempt repairs this answer
    raise RuntimeError("Gemini's script did not validate: "
                       + "; ".join(f"{e['path']}: {e['message']}" for e in last_errors[:6]))


def create_project(script: dict) -> tuple[str, list[str]]:
    from . import storage
    from .api.projects import validate_localize_save

    name = script.get("title") or "Autopilot lesson"
    pid = storage.create_project(name)["meta"]["id"]
    report, out = validate_localize_save(pid, script, force_snapshot=True)
    if out is None:
        raise RuntimeError("script became invalid while saving: "
                           + "; ".join(f"{e['path']}: {e['message']}" for e in report.errors[:6]))
    storage.save_original(pid, out)
    return pid, report.warnings


def narrate(pid: str, cfg: dict) -> dict:
    from . import narration

    res: dict = {}
    for attempt in range(1, int(cfg["narrationAttempts"]) + 1):
        res = narration.generate(pid)
        log(f"Narration: {res['generated']} generated, {res['skipped']} skipped, {len(res['failed'])} failed")
        if not res["failed"]:
            return res
        if attempt < int(cfg["narrationAttempts"]):
            time.sleep(10 * attempt)
    raise RuntimeError("narration failed for: " + "; ".join(f"{f['id']}: {f['error']}" for f in res["failed"][:5]))


def start_server() -> None:
    """Serve fonts and project files to the renderer (Remotion loads them over HTTP)."""
    import httpx
    import uvicorn

    from .main import app

    server = uvicorn.Server(uvicorn.Config(app, host=config.settings.host, port=config.settings.port, log_level="warning"))
    threading.Thread(target=server.run, name="backend", daemon=True).start()
    deadline = time.time() + 60
    while time.time() < deadline:
        try:
            if httpx.get(f"{config.settings.base_url}/api/health", timeout=5).status_code == 200:
                return
        except httpx.HTTPError:
            pass
        time.sleep(0.5)
    raise RuntimeError("backend server did not start")


def render(pid: str, kind: str, cfg: dict, width: int, height: int) -> Path:
    from .render import manager

    r = cfg["render"]
    job = manager.submit(pid, kind, width=width, height=height, fps=int(r["fps"]), crf=int(r["crf"]))
    for w in job.warnings:
        log(f"render warning: {w}")
    deadline = time.time() + 60 * float(cfg["renderTimeoutMinutes"])
    shown = -1
    while job.status not in ("done", "error", "cancelled"):
        if time.time() > deadline:
            manager.cancel(job.id)
            raise RuntimeError(f"{kind} render timed out")
        step = int(job.progress * 10)
        if kind == "video" and step != shown:
            shown = step
            log(f"Rendering video: {job.progress * 100:.0f}% ({job.status})")
        time.sleep(2)
    if job.status != "done":
        tail = "\n".join(list(job.log)[-15:])
        raise RuntimeError(f"{kind} render failed: {job.message}\n{tail}")
    return job.output


def youtube_metadata(pid: str) -> dict:
    """Gemini-written title/description/tags, plus chapters and subtitles from the script."""
    from . import gemini, storage
    from .prompts import youtube_prompt
    from .schema import Script
    from .youtube import build_srt, youtube_package

    data, _ = storage.load_script(pid)
    script = Script.model_validate(data)
    pkg = youtube_package(script)
    meta = {"title": pkg["title"], "description": pkg["description"], "tags": pkg["tags"], "pinnedComment": ""}
    try:
        prompt = youtube_prompt(data) + (
            '\n\nRespond with ONLY JSON: {"title": "best of the five titles", "description": "...", '
            '"tags": ["..."], "pinnedComment": "..."}'
        )
        ai, _ = gemini.generate_json(prompt, log=log, attempts=4)
        if isinstance(ai, dict) and ai.get("title"):
            meta["title"] = str(ai["title"])[:100]
            meta["description"] = str(ai.get("description") or meta["description"])
            if isinstance(ai.get("tags"), list):
                meta["tags"] = [str(t)[:60] for t in ai["tags"] if str(t).strip()][:30]
            meta["pinnedComment"] = str(ai.get("pinnedComment") or "")
    except Exception as exc:  # metadata is optional: fall back to the built-in package
        log(f"YouTube metadata from Gemini failed, using the built-in one: {exc}")
    if pkg["chapters"] and "Chapters" not in meta["description"]:
        chap = "\n".join(f"{c['time']} {c['title']}" for c in pkg["chapters"])
        if len(pkg["chapters"]) >= 3 and pkg["chapters"][0]["time"] in ("0:00", "00:00"):
            meta["description"] += "\n\nChapters:\n" + chap
    meta["chapters"] = pkg["chapters"]
    meta["srt"] = build_srt(script)
    return meta


def upload_to_youtube(video: Path, thumb: Path | None, meta: dict, cfg: dict, summary: dict) -> str | None:
    """Uploads when the YouTube secrets are set; returns the video URL (None when not configured)."""
    from . import youtube_upload

    settings = cfg.get("youtube") or {}
    if settings.get("enabled") is False:
        log("YouTube upload: disabled in automation/config.json")
        return None
    if not youtube_upload.configured():
        log("YouTube upload: secrets not set (video kept as a workflow artifact)")
        return None
    res = youtube_upload.upload(video, thumb, meta, settings, log=log)
    summary["youtubePrivacy"] = res["privacy"]
    summary["warnings"] += res["warnings"]
    for w in res["warnings"]:
        log(f"YouTube: {w}")
    log(f"Uploaded: {res['url']} ({res['privacy']})")
    return res["url"]


# --------------------------------------------------------------------------- main
def run(topic: str | None = None) -> dict:
    OUT.mkdir(parents=True, exist_ok=True)
    started = time.time()
    summary: dict = {"status": "failed", "startedAt": now_iso(), "topic": topic, "step": "start", "warnings": []}
    history = load_history()
    try:
        cfg = load_config()
        if not os.environ.get("GEMINI_API_KEY"):
            # stop before picking a topic so an unconfigured run does not mark topics as failed
            raise RuntimeError("GEMINI_API_KEY is not set (add it as a GitHub repository secret)")
        summary["step"] = "topic"
        if topic:
            summary["topicSource"] = "manual"
        else:
            topic, summary["topicSource"] = pick_topic(cfg, history)
        summary["topic"] = topic
        log(f"Topic: {topic} ({summary['topicSource']})")

        summary["step"] = "script"
        script, model, warnings = make_script(topic, cfg)
        summary.update(model=model, title=script.get("title"), scenes=len(script.get("scenes") or []))
        summary["warnings"] += warnings

        summary["step"] = "project"
        pid, warnings = create_project(script)
        summary["projectId"] = pid
        summary["warnings"] += warnings
        log(f"Project {pid}: {summary['title']} ({summary['scenes']} scenes)")

        summary["step"] = "narration"
        narrate(pid, cfg)

        summary["step"] = "render"
        start_server()
        from . import storage

        data, _ = storage.load_script(pid)
        canvas = data.get("canvas") or {}
        cw, ch = int(canvas.get("width", 1920)), int(canvas.get("height", 1080))
        rw, rh = int(cfg["render"]["width"]), int(cfg["render"]["height"])
        if (cw > ch) != (rw > rh) and cw != ch:  # keep the script's orientation (e.g. Shorts)
            rw, rh = rh, rw
        if cw == ch:
            rw = rh = min(rw, rh)
        video = render(pid, "video", cfg, rw, rh)
        summary["duration"] = round(float(data.get("duration") or 0), 1)

        summary["step"] = "thumbnail"
        thumb: Path | None
        try:
            thumb = render(pid, "still", cfg, rw, rh)
        except Exception as exc:
            thumb = None
            summary["warnings"].append(f"thumbnail failed: {exc}")

        summary["step"] = "metadata"
        meta = youtube_metadata(pid)
        base = video.stem
        final_video = OUT / f"{base}.mp4"
        final_video.write_bytes(video.read_bytes())
        if thumb and thumb.exists():
            (OUT / f"{base}_thumbnail.png").write_bytes(thumb.read_bytes())
        (OUT / f"{base}.srt").write_text(meta.pop("srt"), encoding="utf-8")
        (OUT / f"{base}_youtube.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
        summary.update(video=final_video.name, sizeMB=round(final_video.stat().st_size / 1e6, 1),
                       youtubeTitle=meta["title"])

        summary["step"] = "youtube"
        summary["youtubeUrl"] = upload_to_youtube(final_video, OUT / f"{base}_thumbnail.png", meta, cfg, summary)

        summary["step"] = "done"
        summary["status"] = "success"
    except Exception as exc:
        summary["error"] = f"{type(exc).__name__}: {exc}"
        summary["traceback"] = traceback.format_exc()[-4000:]
        log(f"FAILED during '{summary['step']}': {summary['error']}")
    summary["finishedAt"] = now_iso()
    summary["minutes"] = round((time.time() - started) / 60, 1)
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding="utf-8")
    if summary.get("topic"):
        entry = {k: summary.get(k) for k in
                 ("finishedAt", "status", "topic", "title", "duration", "video", "youtubeUrl", "step", "error")}
        if summary["status"] != "success" and summary.get("step") == "youtube":
            entry["status"] = "upload_failed"
        history.append(entry)
        save_history(history)
    _github_summary(summary)
    return summary


def _github_summary(s: dict) -> None:
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not path:
        return
    icon = "✅" if s["status"] == "success" else "❌"
    rows = [f"## {icon} Autopilot {s['status']}", "", "| | |", "|---|---|"]
    for k in ("topic", "title", "model", "duration", "video", "sizeMB", "minutes", "step", "error"):
        if s.get(k) not in (None, ""):
            rows.append(f"| {k} | {str(s[k]).replace('|', '/')} |")
    with open(path, "a", encoding="utf-8") as fh:
        fh.write("\n".join(rows) + "\n")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Generate, narrate and render one lesson video with Gemini.")
    ap.add_argument("--topic", help="lesson topic (default: next in automation/topics.txt, else Gemini picks one)")
    args = ap.parse_args(argv)
    summary = run((args.topic or "").strip() or None)
    return 0 if summary["status"] == "success" else 1


if __name__ == "__main__":
    sys.exit(main())
