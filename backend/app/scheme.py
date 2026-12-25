"""Scheme of work for the autopilot: courses in ``automation/scheme/<stream>/<NN-name>.txt``.

Each course file starts with ``# key: value`` header lines (title, level, equivalents, exams,
playlist, notes), then one lesson topic per line. Blank lines and other ``#`` lines are ignored.

The autopilot rotates between streams (order from ``config.json`` -> ``scheme.rotation``):
each run takes the stream after the one used last, and inside a stream the first lesson that
is not made yet (courses in file-name order). A lesson that failed twice is skipped
(failures caused by Gemini's limit or an outage do not count).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from .gemini import is_outage

HEADER_KEYS = ("title", "level", "equivalents", "exams", "playlist", "notes")


@dataclass
class Course:
    stream: str
    id: str
    title: str
    level: str = ""
    equivalents: str = ""
    exams: str = ""
    playlist: str = ""
    notes: str = ""  # extra instructions for every lesson of the course
    lessons: list[str] = field(default_factory=list)


@dataclass
class Lesson:
    course: Course
    index: int  # 0-based position in the course

    @property
    def topic(self) -> str:
        return self.course.lessons[self.index]


def parse_course(path: Path, stream: str) -> Course:
    c = Course(stream=stream, id=path.stem, title=path.stem)
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#"):
            key, sep, value = line.lstrip("#").strip().partition(":")
            if sep and key.strip().lower() in HEADER_KEYS and not c.lessons:
                setattr(c, key.strip().lower(), value.strip())
            continue
        if line not in c.lessons:
            c.lessons.append(line)
    c.playlist = (c.playlist or c.title)[:150]
    return c


def load(root: Path) -> dict[str, list[Course]]:
    """{stream: [courses in file-name order]} for every folder under ``root``."""
    out: dict[str, list[Course]] = {}
    if not root.is_dir():
        return out
    for d in sorted(p for p in root.iterdir() if p.is_dir()):
        courses = [parse_course(f, d.name) for f in sorted(d.glob("*.txt"))]
        courses = [c for c in courses if c.lessons]
        if courses:
            out[d.name] = courses
    return out


def _key(topic: str) -> str:
    return " ".join(topic.lower().split())


def next_lesson(root: Path, rotation: list[str] | None, history: list[dict], max_fails: int = 2,
                paused: list[str] | None = None, strict: bool = False,
                recent: list[dict] | None = None) -> Lesson | None:
    """strict: streams outside ``rotation`` are used only once every rotation stream is finished
    (otherwise they take turns after it). recent: the runs whose last stream sets the place in the
    rotation (default: all of ``history``), e.g. only the runs of one daily slot."""
    streams = {k: v for k, v in load(root).items() if k not in (paused or [])}
    if not streams:
        return None
    listed = [s for s in dict.fromkeys(rotation or []) if s in streams]
    extras = [s for s in streams if s not in listed]
    order = listed if (strict and listed) else listed + extras
    done = {_key(h["topic"]) for h in history
            if h.get("status") in ("success", "upload_failed") and h.get("topic")}
    fails: dict[str, int] = {}
    for h in history:
        if h.get("status") == "failed" and h.get("topic") and not is_outage(h.get("error")):
            fails[_key(h["topic"])] = fails.get(_key(h["topic"]), 0) + 1
    last = next((h.get("stream") for h in reversed(history if recent is None else recent)
                 if h.get("stream") in order), None)
    start = (order.index(last) + 1) % len(order) if last else 0
    names = [order[(start + i) % len(order)] for i in range(len(order))]
    if order is listed:
        names += extras  # strict: the other streams only once the rotation is finished
    for name in names:
        for course in streams[name]:
            for idx, topic in enumerate(course.lessons):
                k = _key(topic)
                if k not in done and fails.get(k, 0) < max_fails:
                    return Lesson(course, idx)
    return None


def lesson_notes(lesson: Lesson) -> str:
    """Context for the lesson prompt: where this lesson sits in its course."""
    c, i = lesson.course, lesson.index
    lines = [f'This video is lesson {i + 1} of {len(c.lessons)} in the course "{c.title}".']
    if c.equivalents:
        lines.append(f"The course matches: {c.equivalents}.")
    if c.exams:
        lines.append(f"Relevant exams: {c.exams}. Use the style of worked examples these exams expect.")
    if c.notes:
        lines.append(f"Instructions for this course: {c.notes}")
    before = c.lessons[max(0, i - 3):i]
    if before:
        lines.append("Earlier lessons (the viewer may have seen them; you can refer back briefly): " + "; ".join(before) + ".")
    if i + 1 < len(c.lessons):
        lines.append(f"Next lesson (do not teach it here, you may mention it at the end): {c.lessons[i + 1]}.")
    return "\n".join(lines)
