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
import re
import sys
import threading
import time
import traceback
from datetime import datetime, timedelta, timezone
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
    "narrationAttempts": 6,
    "narrationRetrySeconds": 30,
    "renderTimeoutMinutes": 300,
    "scheme": {"enabled": True, "rotation": []},
    "frameCheck": {"enabled": True, "maxFrames": 14, "fix": True, "maxFixScenes": 4},
    "shorts": {"enabled": False, "count": 2, "maxSeconds": 178, "voiceRate": 8, "frameCheck": True,
               "publishDelayHours": [],
               "descriptionFooter": "", "ribbon": None},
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


def slot_rotation(cfg: dict) -> tuple[str, int | None, list[str] | None]:
    """(season, slot number, rotation) of this run's daily slot, from $AUTOPILOT_SEASON and
    $AUTOPILOT_SLOT (set by automation/gate.py) and config.json "schedule". The rotation is None
    when there is no such slot: then scheme.rotation is used."""
    season = os.environ.get("AUTOPILOT_SEASON", "").strip()
    try:
        slot_no = int(os.environ.get("AUTOPILOT_SLOT", "").strip())
    except ValueError:
        return season, None, None
    for s in (cfg.get("schedule") or {}).get("seasons") or []:
        if s.get("name") == season:
            slots = s.get("slots") or []
            if 1 <= slot_no <= len(slots) and slots[slot_no - 1].get("rotation"):
                return season, slot_no, [str(x) for x in slots[slot_no - 1]["rotation"]]
    return season, slot_no, None


def is_exam_prep(lesson) -> bool:
    """A JAMB/WAEC exam-preparation course (its titles name the exam, not a US course)."""
    return lesson is not None and "JAMB" in f"{lesson.course.title} {lesson.course.stream}".upper()


def pick_topic(cfg: dict, history: list[dict]):
    """(topic, source, scheme lesson or None).

    Order: automation/topics.txt (manual queue), then the scheme of work in automation/scheme/
    (rotating between streams), then a topic suggested by Gemini.
    """
    from . import gemini, scheme

    # a video that was made but failed to upload is not made again (it is in the run's artifacts)
    done = {h["topic"].strip().lower() for h in history
            if h.get("status") in ("success", "upload_failed") and h.get("topic")}
    fails: dict[str, int] = {}
    for h in history:
        if h.get("status") == "failed" and h.get("topic") and not gemini.is_outage(h.get("error")):
            k = h["topic"].strip().lower()
            fails[k] = fails.get(k, 0) + 1
    for t in queued_topics():
        k = t.lower()
        if k not in done and fails.get(k, 0) < 2:
            return t, "topics.txt", None
    sch = cfg.get("scheme") or {}
    if sch.get("enabled", True):
        season, slot_no, rotation = slot_rotation(cfg)
        if rotation is not None:  # this daily slot has its own rotation (config.json "schedule")
            log(f"Slot {slot_no} of the '{season}' season: rotation {', '.join(rotation)}")
            recent = [h for h in history if h.get("season") == season and h.get("slotNo") == slot_no]
            lesson = scheme.next_lesson(AUTOMATION / "scheme", rotation, history, strict=True, recent=recent,
                                        paused=list(sch.get("paused") or []))
        else:
            lesson = scheme.next_lesson(AUTOMATION / "scheme", list(sch.get("rotation") or []), history,
                                        paused=list(sch.get("paused") or []))
        if lesson:
            return lesson.topic, "scheme", lesson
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
    return topic, "gemini", None


# --------------------------------------------------------------------------- steps
def promo_for(lesson, cfg: dict) -> dict | None:
    """The first rule in config.json "promos" whose "match" regex fits the lesson's course."""
    import re

    if lesson is None:
        return None
    c = lesson.course
    text = " ".join([c.title, c.level, c.equivalents, c.exams])
    for rule in cfg.get("promos") or []:
        try:
            if rule.get("match") and re.search(rule["match"], text, re.IGNORECASE):
                return rule
        except re.error:
            log(f"promo rule has a bad 'match' pattern: {rule.get('match')!r}")
    return None


def promo_banner(rule: dict) -> dict | None:
    """The script's "promo" ribbon, with the icon embedded as a data: URL."""
    import base64
    import mimetypes

    b = dict(rule.get("banner") or {})
    if not b.get("name"):
        return None
    icon = b.get("icon")
    if icon and not str(icon).startswith(("data:", "http")):
        path = REPO / icon
        if path.exists():
            mime = mimetypes.guess_type(path.name)[0] or "image/png"
            b["icon"] = f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode("ascii")
        else:
            log(f"promo icon not found: {path}")
            b["icon"] = None
    return b


def ready_script(topic: str) -> tuple[dict, list[str], Path] | None:
    """A finished, checked script in automation/ready/*.json whose "topic" is this topic."""
    from .normalize import validate

    key = " ".join(topic.lower().split())
    for path in sorted((AUTOMATION / "ready").glob("*.json")):
        try:
            text = path.read_text(encoding="utf-8")
            if " ".join(str(json.loads(text).get("topic", "")).lower().split()) != key:
                continue
        except (OSError, ValueError, AttributeError):
            continue
        report = validate(text)
        if report.ok and report.script:
            return report.script, report.warnings, path
        log(f"Ready script {path.name} does not validate; asking Gemini instead")
    return None


def make_script(topic: str, cfg: dict, lesson=None) -> tuple[dict, str, list[str]]:
    """Use a ready script when there is one; else ask Gemini (and on validation errors ask it to fix
    them). Returns (script, source/model, warnings)."""
    from . import scheme
    from .prompts import lesson_prompt

    ready = ready_script(topic)
    if ready:
        script, warnings, path = ready
        log(f"Using the ready script {path.name}")
        return script, f"ready:{path.name}", warnings

    level, notes = cfg.get("level"), cfg.get("notes") or ""
    if lesson is not None:
        level = lesson.course.level or level
        notes = (notes + "\n\n" + scheme.lesson_notes(lesson)).strip()
    prompt = lesson_prompt(topic, level, cfg.get("sceneCount"), notes, cfg.get("aspect"))
    script, model, warnings = gemini_script(prompt, cfg, "the lesson script")
    if not script.get("topic"):
        script["topic"] = topic
    return script, model, warnings


MATHS_AS_TEXT = re.compile(r"\^|\bsqrt\(|\\frac|\\sqrt")


def maths_as_text(script: dict) -> list[dict]:
    """Write/text events that type maths (8^(2/3), x^2, sqrt(9)) instead of using an equation event,
    in the validator's error format. On the board these show a caret instead of a real power."""
    out: list[dict] = []

    def walk(events: list, path: str) -> None:
        for j, ev in enumerate(events or []):
            here = f"{path}.events[{j}]" if not path.endswith("children") else f"{path}[{j}]"
            if ev.get("type") in ("write", "text") and MATHS_AS_TEXT.search(str(ev.get("content") or "")):
                out.append({"path": here, "message": (
                    f"event {ev.get('id')!r} types maths as plain text ({str(ev.get('content'))[:60]!r}), so the viewer "
                    "sees a caret instead of a real power. Make it an \"equation\" event with LaTeX "
                    "(e.g. 8^{\\frac{2}{3}}, x^{2}, 10^{-9}; put words in \\text{...}), same id, position and narration.")})
            if ev.get("children"):
                walk(ev["children"], f"{here}.children")

    for i, sc in enumerate(script.get("scenes") or []):
        walk(sc.get("events") or [], f"scenes[{i}]")
    return out


def _latex_chars(latex: str) -> float:
    """Rough printed width of LaTeX in characters (a fraction counts as its wider part, exponents
    as smaller); enough to catch lines that cannot fit a phone screen."""
    s = latex
    for _ in range(6):  # innermost first
        s2 = re.sub(r"\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}",
                    lambda m: max(m.group(1), m.group(2), key=len), s)
        s2 = re.sub(r"\\sqrt(\[[^\]]*\])?\{([^{}]*)\}", lambda m: "~" + m.group(2), s2)
        s2 = re.sub(r"\\(?:text|mathrm|mathbf|textbf|operatorname)\{([^{}]*)\}", lambda m: m.group(1), s2)
        s2 = re.sub(r"[\^_]\{([^{}]*)\}", lambda m: "'" * -(-len(m.group(1)) * 6 // 10), s2)
        if s2 == s:
            break
        s = s2
    s = re.sub(r"\\(left|right|displaystyle|,|;|!|quad|qquad)", "", s)
    s = re.sub(r"\\[a-zA-Z]+", "x", s)  # \times, \lambda, ... = one symbol
    s = re.sub(r"[{}\s]", "", s)  # braces take no room; spaces are added by TeX around operators anyway
    return len(s) + 1.0 * len(re.findall(r"[=+\-<>]|x", s))  # TeX puts space around operators


def _text_em(line: str) -> float:
    """Rough width of handwritten/typeset text in em: capitals are much wider than small letters."""
    em = 0.0
    for ch in line:
        if ch.isupper():
            em += 0.72
        elif ch.isdigit():
            em += 0.55
        elif ch.isspace() or ch in ".,:;!'|()":
            em += 0.3
        else:
            em += 0.5
    return em


def too_wide(script: dict) -> list[dict]:
    """Portrait (Shorts) only: lines that would run past the right edge of the phone screen, in the
    validator's error format. Widths are estimates, checked against rendered Shorts (within ~10%)."""
    canvas = script.get("canvas") or {}
    w, h = int(canvas.get("width", 1920)), int(canvas.get("height", 1080))
    if h <= w:
        return []
    right = w - 150  # YouTube's like/comment buttons cover the right edge
    out: list[dict] = []
    for i, sc in enumerate(script.get("scenes") or []):
        for j, ev in enumerate(sc.get("events") or []):
            t = ev.get("type")
            x = float((ev.get("position") or {}).get("x") or 0)
            if t in ("write", "text"):
                size = float(ev.get("fontSize") or (72 if t == "write" else 48))
                if t == "text" and ev.get("maxWidth"):
                    width = float(ev["maxWidth"])
                else:
                    longest = max((_text_em(line) for line in str(ev.get("content") or "").split("\n")), default=0)
                    width = longest * size * (1.05 if t == "text" and ev.get("bold") else 1.0)
            elif t == "equation":
                size = float(ev.get("fontSize") or 64)
                latex = ev.get("latex") or "".join(p.get("latex", "") for p in ev.get("parts") or [])
                width = _latex_chars(latex) * size * 0.6  # KaTeX glyphs are wider than handwriting
            else:
                continue
            if x + width > right:
                out.append({"path": f"scenes[{i}].events[{j}]", "message": (
                    f"event {ev.get('id')!r} is about {x + width:.0f} px wide on a {w} px phone screen, so it runs off "
                    f"the right edge (everything must end before x = {right}). Split it into shorter lines (one event per "
                    "line, moving the lines below down) or use a smaller fontSize (not under 80).")})
    return out


def script_problems(script: dict) -> list[dict]:
    """Problems Gemini is asked to fix before anything is rendered."""
    return maths_as_text(script) + too_wide(script)


def gemini_script(prompt: str, cfg: dict, what: str) -> tuple[dict, str, list[str]]:
    """Ask Gemini for a script; on validation errors (or maths typed as text, or Shorts lines too wide)
    ask it to repair its own answer. Those layout problems alone never fail the run: the last answer
    is then kept with a warning."""
    from . import gemini
    from .normalize import validate
    from .prompts import fix_prompt

    last_errors: list = []
    attempts = int(cfg["scriptAttempts"])
    for attempt in range(1, attempts + 1):
        log(f"Asking Gemini for {what} (attempt {attempt})")
        text, model = gemini.generate(prompt, log=log)
        report = validate(text)
        if report.ok and report.script:
            problems = script_problems(report.script)
            if not problems:
                return report.script, model, report.warnings
            if attempt == attempts:
                return report.script, model, report.warnings + [
                    f"{what}: {len(problems)} layout/notation problem(s) left, e.g. {problems[0]['message'][:120]}"]
            log(f"Script has {len(problems)} problem(s) (maths typed as text / lines too wide); asking Gemini to fix them: "
                + "; ".join(p["message"][:90] for p in problems[:3]))
            prompt = fix_prompt(text, problems)
            continue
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

    # The free Edge voice service sometimes drops connections for a minute or two: wait longer each time
    # (30 s, 60 s, 90 s, ...). Lines that are already made are kept, so a retry only redoes the failed ones.
    res: dict = {}
    attempts, wait = int(cfg["narrationAttempts"]), float(cfg.get("narrationRetrySeconds", 30))
    for attempt in range(1, attempts + 1):
        res = narration.generate(pid)
        log(f"Narration: {res['generated']} generated, {res['skipped']} skipped, {len(res['failed'])} failed")
        if not res["failed"]:
            return res
        if attempt < attempts:
            log(f"Narration: {len(res['failed'])} line(s) failed; trying again in {wait * attempt:.0f} s")
            time.sleep(wait * attempt)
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


SUBJECT_BY_STREAM = (("biology", "biology"), ("chemistry", "chemistry"), ("physics", "physics"),
                     ("economics", "economics"), ("commerce", "economics"), ("english", "english"),
                     ("literature", "english"), ("government", "government"), ("computing", "computing"))


def _short_badge(text: str, limit: int = 28) -> str:
    """Badge text cut at a word boundary (no dangling '&', 'and' or comma)."""
    if len(text) <= limit:
        return text
    cut = text[:limit + 1].rsplit(" ", 1)[0]
    return re.sub(r"[\s,&·]+(and)?$", "", cut, flags=re.I).strip()


def thumb_style(lesson, now: datetime | None = None) -> dict:
    """Audience, subject and badge for the lesson's thumbnails (see studio/src/video/thumbArt.tsx):
    JAMB/WAEC candidates, school students (badge = the US course) or college students."""
    if lesson is None:
        return {}
    c = lesson.course
    subject = next((s for key, s in SUBJECT_BY_STREAM if key in c.stream), "maths")
    if is_exam_prep(lesson):
        now = now or datetime.now()
        year = now.year + 1 if now.month >= 6 else now.year  # the next UTME sitting (April-May)
        name = re.sub(r"^JAMB\s+(UTME\s+)?", "", c.title, flags=re.I)
        name = {"Mathematics": "Maths", "Use of English": "English", "Literature in English": "Literature"}.get(name, name)
        return {"audience": "exam", "subject": subject, "badge": _short_badge(f"JAMB {year} · {name}")}
    if c.stream in ("university", "computing") or c.stream.endswith("-university") or c.title.startswith("University"):
        name = re.sub(r"^University\s+", "", c.title)
        return {"audience": "university", "subject": subject, "badge": _short_badge(f"College · {name}")}
    us = re.search(r"\bUS ([^·]+)", c.equivalents or "")
    name = re.sub(r"\s*\(.*?\)", "", us.group(1)).strip() if us else c.title
    return {"audience": "school", "subject": subject, "badge": _short_badge(name)}


def render(pid: str, kind: str, cfg: dict, width: int, height: int, thumb: dict | None = None) -> Path:
    from .render import manager

    r = cfg["render"]
    job = manager.submit(pid, kind, width=width, height=height, fps=int(r["fps"]), crf=int(r["crf"]), thumb=thumb)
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


def playlist_order(course, index: int, history: list[dict]) -> list[str]:
    """YouTube video ids of the course's lessons in scheme order, for sorting its playlist.
    The lesson being uploaded now is the placeholder youtube_upload.THIS_VIDEO."""
    from .youtube_upload import THIS_VIDEO

    made: dict[str, str] = {}
    for h in history:  # the latest successful upload of each topic wins
        url = h.get("youtubeUrl") or ""
        if h.get("status") == "success" and h.get("topic") and url:
            made[" ".join(h["topic"].lower().split())] = url.rstrip("/").rsplit("/", 1)[-1].split("?")[0]
    order: list[str] = []
    for i, topic in enumerate(course.lessons):
        vid = THIS_VIDEO if i == index else made.get(" ".join(topic.lower().split()))
        if vid and vid not in order:
            order.append(vid)
    return order


def youtube_metadata(pid: str, lesson=None, promo: dict | None = None) -> dict:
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
        course_hint = ""
        if lesson is not None:
            c = lesson.course
            course_hint = (f'\n\nThis video is lesson {lesson.index + 1} of the course "{c.title}" for {c.level}. '
                           f"Viewers come from many countries: {c.equivalents}. Exams: {c.exams}. "
                           "Mention the most relevant exams/classes in the description and tags, without stuffing. ")
            if is_exam_prep(lesson):
                course_hint += ("This lesson is for Nigerian JAMB UTME and WAEC candidates: start the title with "
                                "the exam and subject, e.g. 'JAMB Physics: Projectile Motion Past Questions Solved' "
                                "or 'JAMB English: Concord Rules With Past Questions', and use tags such as JAMB "
                                "past questions, UTME, WAEC, CBT.")
            else:
                course_hint += ("Most viewers are US students: when one of the US courses above fits (e.g. "
                                "'Discrete Math', 'AP Physics 1', 'AP Chemistry', 'Calc 1', 'SAT Math'), start the "
                                "title with it, e.g. 'Discrete Math: Truth Tables for AND, OR and NOT'.")
        prompt = youtube_prompt(data) + course_hint + (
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
    if lesson is not None:
        c = lesson.course
        meta["description"] += f"\n\n📚 Course: {c.title} (lesson {lesson.index + 1} of {len(c.lessons)})"
        if c.equivalents:
            meta["description"] += f"\n🌍 For: {c.equivalents}"
        if promo and promo.get("description"):
            meta["description"] += "\n\n" + promo["description"]
        meta["playlistTitle"] = c.playlist
        meta["playlistDescription"] = (f"{c.title}: step-by-step lessons for {c.level}. "
                                       + (f"Matches {c.equivalents}." if c.equivalents else ""))
        meta["playlistOrder"] = playlist_order(c, lesson.index, load_history())
    meta["chapters"] = pkg["chapters"]
    meta["srt"] = build_srt(script)
    return meta


def visual_check(pid: str, video: Path, script: dict, cfg: dict, summary: dict,
                 dims: tuple[int, int], frames_dir: Path | None = None) -> tuple[str, Path]:
    """Gemini looks at frames of the video; scenes with major problems are rewritten and the video
    is rendered again. Never fails the run: on any error the first video is kept."""
    from . import review, storage

    fc = cfg.get("frameCheck") or {}
    if not fc.get("enabled", True):
        return pid, video
    try:
        data, _ = storage.load_script(pid)
        problems = review.check(video, data, frames_dir or OUT / "frames", max_frames=int(fc.get("maxFrames", 14)), log=log)
    except Exception as exc:
        summary["warnings"].append(f"visual check skipped: {exc}")
        log(f"Visual check skipped: {exc}")
        return pid, video
    major = [p for p in problems if p["severity"] == "major"]
    summary["visualCheck"] = {"problems": len(problems), "major": len(major)}
    for p in problems:
        log(f"Visual check [{p['severity']}] {p['scene']}: {p['issue']}")
    if not major or not fc.get("fix", True):
        return pid, video
    try:
        new_script, fixed = review.fix_scenes(script, problems, max_scenes=int(fc.get("maxFixScenes", 4)), log=log)
        if not fixed:
            return pid, video
        from .normalize import validate

        report = validate(json.dumps(new_script, ensure_ascii=False))
        if not (report.ok and report.script):
            raise RuntimeError("fixed script did not validate: "
                               + "; ".join(f"{e['path']}: {e['message']}" for e in report.errors[:4]))
        log(f"Visual check: re-rendering with fixed scenes {', '.join(fixed)}")
        new_pid, _ = create_project(report.script)
        narrate(new_pid, cfg)
        new_video = render(new_pid, "video", cfg, *dims)
        summary["visualCheck"]["fixedScenes"] = fixed
        summary["projectId"] = new_pid
        return new_pid, new_video
    except Exception as exc:
        summary["warnings"].append(f"visual check fix failed, kept the first video: {exc}")
        log(f"Visual check fix failed, keeping the first video: {exc}")
        return pid, video


def upload_to_youtube(video: Path, thumb: Path | None, meta: dict, cfg: dict, summary: dict,
                      settings: dict | None = None) -> str | None:
    """Uploads when the YouTube secrets are set; returns the video URL (None when not configured)."""
    from . import youtube_upload

    if settings is None:
        settings = cfg.get("youtube") or {}
    if settings.get("enabled") is False:
        log("YouTube upload: disabled in automation/config.json")
        return None
    if not youtube_upload.configured():
        log("YouTube upload: secrets not set (video kept as a workflow artifact)")
        return None
    res = youtube_upload.upload(video, thumb, meta, settings, log=log)
    summary["youtubePrivacy"] = res["privacy"]
    summary["youtubePublishAt"] = res.get("publishAt")
    summary["warnings"] += res["warnings"]
    for w in res["warnings"]:
        log(f"YouTube: {w}")
    log(f"Uploaded: {res['url']} ({res['privacy']})")
    return res["url"]


# --------------------------------------------------------------------------- Shorts
DEFAULT_RIBBON = {
    "name": "▶ FULL LESSON",
    "subtitle": "on Step Teacher",
    "icon": "branding/logo-800.png",
    "atEnd": True,  # once, after the teaching: the Short is a lesson, not an advert
    "show": 8,
}


def shorts_ribbon(main_title: str, sc: dict) -> dict | None:
    """The "Full lesson" ribbon at the top of a Short, shown once over its last seconds."""
    ribbon = {**DEFAULT_RIBBON, **(sc.get("ribbon") or {})}
    ribbon["position"] = "top"
    ribbon.setdefault("messages", None)
    if not ribbon["messages"]:
        ribbon["messages"] = [f"Full lesson: {main_title}", "Link in the description"]
    return promo_banner({"banner": ribbon})


def shorts_metadata(script: dict, main_url: str, main_meta: dict, sc: dict) -> dict:
    title = (script.get("title") or main_meta["title"]).strip()[:100]
    lines = [f"▶ Full lesson, every step explained: {main_url}", f"📺 {main_meta['title']}"]
    if script.get("description"):
        lines += ["", str(script["description"]).strip()]
    lines += ["", "#shorts #StepTeacher"]
    tags = [t for t in (main_meta.get("tags") or [])][:12] + ["shorts"]
    return {"title": title, "description": "\n".join(lines), "tags": tags}


def publish_time(posted: datetime, delays: list[float], i: int) -> str | None:
    """When Short i goes public: `delays[i]` hours after the main video (the last delay repeats),
    as YouTube's RFC 3339 UTC time. None = publish at once (no delay, or the time is under
    15 minutes away, too close for YouTube to schedule)."""
    if not delays:
        return None
    hours = delays[min(i, len(delays) - 1)]
    at = posted + timedelta(hours=hours)
    if hours <= 0 or at < datetime.now(timezone.utc) + timedelta(minutes=15):
        return None
    return at.replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")


def make_shorts(main_pid: str, main_url: str | None, main_meta: dict, lesson, cfg: dict,
                summary: dict, thumb_art: str | None = None) -> list[dict]:
    """Make, render and upload the Shorts of a finished lesson; each links to the main video.

    Never fails the run: a Short that fails is reported in the summary (and its file, if one
    was rendered, stays in autopilot-out/shorts/ for the workflow to keep)."""
    from . import storage
    from .prompts import SHORT_ANGLES, shorts_prompt

    sc = cfg.get("shorts") or {}
    count = int(sc.get("count") or 0)
    if not sc.get("enabled") or count <= 0:
        return []
    if not main_url:
        log("Shorts: skipped, the main video is not on YouTube, so there is nothing to link to")
        summary["warnings"].append("Shorts skipped: the main video was not uploaded to YouTube")
        return []
    main_data, _ = storage.load_script(main_pid)
    level = cfg.get("level")
    if lesson is not None:
        level = lesson.course.level or level
    notes = cfg.get("notes") or ""
    if is_exam_prep(lesson):
        notes += ("\nThis Short is for Nigerian JAMB UTME and WAEC candidates: use a real UTME-style 4-option "
                  "question, and start the title with the exam and subject, e.g. 'JAMB Chemistry: ...' "
                  "(not a US course name).")
    shorts_dir = OUT / "shorts"
    shorts_dir.mkdir(parents=True, exist_ok=True)
    yt = dict(cfg.get("youtube") or {})
    yt["playlistId"] = ""  # Shorts stay out of the course playlists (and save upload quota)
    yt["descriptionFooter"] = sc.get("descriptionFooter") or yt.get("descriptionFooter") or ""
    r = cfg["render"]
    rw, rh = min(int(r["width"]), int(r["height"])), max(int(r["width"]), int(r["height"]))
    # the Shorts' delays count from when the main video goes public (now, unless it was scheduled)
    posted = (datetime.fromisoformat(summary["youtubePublishAt"].replace("Z", "+00:00"))
              if summary.get("youtubePublishAt") else datetime.now(timezone.utc))
    delays = [float(h) for h in (sc.get("publishDelayHours") or [])]
    results: list[dict] = []
    for i in range(count):
        angle, how = SHORT_ANGLES[i % len(SHORT_ANGLES)]
        res: dict = {"n": i + 1, "angle": angle, "status": "failed", "step": "script"}
        sub: dict = {"warnings": []}
        try:
            made = [f"{r['title']}: {r.get('teaches') or ''}".strip(": ") for r in results if r.get("title")]
            script, model, _ = gemini_script(shorts_prompt(main_data, angle, how, level, notes, made),
                                             cfg, f"Short {i + 1} ({angle})")
            script["canvas"] = {**(script.get("canvas") or {}), "width": 1080, "height": 1920}
            script.setdefault("defaults", {})["rate"] = int(sc.get("voiceRate", 8))
            script["topic"] = script.get("topic") or main_data.get("topic")
            ribbon = shorts_ribbon(main_meta["title"], sc)
            if ribbon:
                script["promo"] = ribbon
            res.update(title=script.get("title"), model=model, teaches=script.get("description") or "")

            res["step"] = "project"
            pid, _ = create_project(script)
            res["step"] = "narration"
            narrate(pid, cfg)
            res["step"] = "render"
            video = render(pid, "video", cfg, rw, rh)
            if sc.get("frameCheck", True):
                res["step"] = "visual check"
                pid, video = visual_check(pid, video, script, cfg, sub, (rw, rh), OUT / f"frames-short{i + 1}")
            data, _ = storage.load_script(pid)
            res["duration"] = round(float(data.get("duration") or 0), 1)
            if res["duration"] > float(sc.get("maxSeconds", 178)):
                raise RuntimeError(f"the Short is {res['duration']} s long, over the {sc.get('maxSeconds', 178)} s "
                                   "limit for YouTube Shorts")

            res["step"] = "youtube"
            meta = shorts_metadata(script, main_url, main_meta, sc)
            when = publish_time(posted, delays, i)
            if when:
                meta["publishAt"] = when
            final = shorts_dir / f"short{i + 1}_{video.stem}.mp4"
            final.write_bytes(video.read_bytes())
            res["step"] = "thumbnail"
            thumb_png: Path | None = shorts_dir / f"{final.stem}_thumbnail.jpg"
            try:  # portrait (1080x1920) thumbnail in the lesson's audience style
                thumb_png.write_bytes(render(pid, "still", cfg, rw, rh,
                                              {**thumb_style(lesson), **({"art": thumb_art} if thumb_art else {})}).read_bytes())
            except Exception as exc:
                thumb_png = None
                sub["warnings"].append(f"thumbnail failed: {exc}")
            res["step"] = "youtube"
            (shorts_dir / f"{final.stem}_youtube.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False),
                                                                   encoding="utf-8")
            res.update(video=final.name, youtubeTitle=meta["title"])
            # a custom thumbnail costs 50 more API units per Short: off unless shorts.uploadThumbnail is true
            url = upload_to_youtube(final, thumb_png if sc.get("uploadThumbnail") else None, meta, cfg, sub, settings=yt)
            # a youtu.be link opens even a Short in the normal player; /shorts/ opens the Shorts player
            res["youtubeUrl"] = url.replace("https://youtu.be/", "https://youtube.com/shorts/") if url else url
            res["publishAt"] = sub.get("youtubePublishAt")
            if res["youtubeUrl"]:
                final.unlink()  # on YouTube now: no copy is kept on GitHub

            res["step"] = "done"
            res["status"] = "success"
        except Exception as exc:
            res["error"] = f"{type(exc).__name__}: {exc}"[:600]
            log(f"Short {i + 1} FAILED during '{res['step']}': {res['error']}")
        if sub["warnings"]:
            summary["warnings"] += [f"Short {i + 1}: {w}" for w in sub["warnings"]]
        results.append(res)
    return results


# --------------------------------------------------------------------------- main
def run(topic: str | None = None, shorts: bool = True) -> dict:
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
        lesson = None
        if topic:
            summary["topicSource"] = "manual"
        else:
            topic, summary["topicSource"], lesson = pick_topic(cfg, history)
        summary["topic"] = topic
        if lesson is not None:
            summary.update(stream=lesson.course.stream, course=lesson.course.title, lessonNo=lesson.index + 1)
        season, slot_no, _ = slot_rotation(cfg)
        if slot_no:
            summary.update(season=season, slotNo=slot_no, slot=os.environ.get("AUTOPILOT_SLOT_KEY") or None)
        log(f"Topic: {topic} ({summary['topicSource']}"
            + (f", {lesson.course.title} lesson {lesson.index + 1}" if lesson is not None else "") + ")")

        summary["step"] = "script"
        script, model, warnings = make_script(topic, cfg, lesson)
        promo = promo_for(lesson, cfg)
        if promo and promo_banner(promo):
            script["promo"] = promo_banner(promo)
            summary["promo"] = script["promo"]["name"]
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

        summary["step"] = "visual check"
        pid, video = visual_check(pid, video, script, cfg, summary, (rw, rh))
        data, _ = storage.load_script(pid)
        summary["duration"] = round(float(data.get("duration") or 0), 1)

        summary["step"] = "thumbnail"
        thumb_art = None
        if (cfg.get("thumbnail") or {}).get("geminiArt", True):  # topic illustration drawn by Gemini
            from .thumbart import make_art

            log("Asking Gemini for the thumbnail illustration")
            thumb_art = make_art(script, log=log)
            if not thumb_art:
                summary["warnings"].append("thumbnail art: Gemini gave no usable SVG (subject art used)")
        thumb: Path | None
        try:
            thumb = render(pid, "still", cfg, rw, rh, {**thumb_style(lesson), **({"art": thumb_art} if thumb_art else {})})
        except Exception as exc:
            thumb = None
            summary["warnings"].append(f"thumbnail failed: {exc}")

        summary["step"] = "metadata"
        meta = youtube_metadata(pid, lesson, promo)
        base = video.stem
        final_video = OUT / f"{base}.mp4"
        final_video.write_bytes(video.read_bytes())
        if thumb and thumb.exists():
            (OUT / f"{base}_thumbnail.jpg").write_bytes(thumb.read_bytes())
        (OUT / f"{base}.srt").write_text(meta.pop("srt"), encoding="utf-8")
        (OUT / f"{base}_youtube.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
        summary.update(video=final_video.name, sizeMB=round(final_video.stat().st_size / 1e6, 1),
                       youtubeTitle=meta["title"])

        summary["step"] = "youtube"
        delay = float((cfg.get("youtube") or {}).get("publishDelayHours") or 0)
        when = publish_time(datetime.now(timezone.utc), [delay], 0) if delay > 0 else None
        if when:  # uploaded now as scheduled: YouTube makes it public `delay` hours later
            meta["publishAt"] = when
        summary["youtubeUrl"] = upload_to_youtube(final_video, OUT / f"{base}_thumbnail.jpg", meta, cfg, summary)

        if shorts:
            summary["step"] = "shorts"
            summary["shorts"] = make_shorts(pid, summary["youtubeUrl"], meta, lesson, cfg, summary, thumb_art)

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
                 ("finishedAt", "status", "topic", "stream", "course", "lessonNo", "season", "slotNo", "slot", "title",
                  "duration", "video",
                  "youtubeUrl", "youtubePublishAt", "step", "error")}
        if summary.get("shorts"):
            entry["shorts"] = [{k: sh.get(k) for k in ("title", "youtubeUrl", "publishAt", "status", "error")}
                               for sh in summary["shorts"]]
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
    for k in ("topic", "course", "lessonNo", "title", "model", "duration", "video", "sizeMB", "minutes", "step", "error"):
        if s.get(k) not in (None, ""):
            rows.append(f"| {k} | {str(s[k]).replace('|', '/')} |")
    for i, sh in enumerate(s.get("shorts") or [], 1):
        rows.append(f"| short {i} | {str(sh.get('youtubeUrl') or sh.get('error') or sh.get('status')).replace('|', '/')} |")
    with open(path, "a", encoding="utf-8") as fh:
        fh.write("\n".join(rows) + "\n")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Generate, narrate and render one lesson video with Gemini.")
    ap.add_argument("--topic", help="lesson topic (default: next in automation/topics.txt, then the scheme of work, "
                    "else Gemini picks one)")
    ap.add_argument("--no-shorts", action="store_true", help="do not make the Shorts for this run")
    args = ap.parse_args(argv)
    summary = run((args.topic or "").strip() or None, shorts=not args.no_shorts)
    return 0 if summary["status"] == "success" else 1


if __name__ == "__main__":
    sys.exit(main())
