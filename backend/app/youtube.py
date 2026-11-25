"""YouTube helpers: SRT subtitles, chapters, titles, description and tags."""
from __future__ import annotations

import re
from datetime import datetime

from .schema import Script
from .timing import narration_length

MAX_CUE_CHARS = 84
LINE_CHARS = 42

STOPWORDS = {
    "a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "with", "by", "at", "is", "are", "be", "how", "what",
    "why", "we", "you", "our", "your", "it", "its", "this", "that", "from", "as", "into", "step", "steps", "using",
    "lesson", "part", "scene", "intro", "summary", "do", "does", "let", "lets", "s", "x", "y",
}


def fmt_srt_time(t: float) -> str:
    ms = max(0, int(round(t * 1000)))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def fmt_chapter_time(t: float) -> str:
    t = int(t)
    h, rem = divmod(t, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def _split_long(sentence: str, limit: int) -> list[str]:
    words = sentence.split()
    out, cur = [], ""
    for w in words:
        if cur and len(cur) + 1 + len(w) > limit:
            out.append(cur)
            cur = w
        else:
            cur = f"{cur} {w}" if cur else w
    if cur:
        out.append(cur)
    return out


def split_cues(text: str, limit: int = MAX_CUE_CHARS) -> list[str]:
    """Split narration into subtitle chunks of at most ``limit`` characters."""
    text = " ".join(text.split())
    if not text:
        return []
    sentences = re.split(r"(?<=[.!?;:])\s+", text)
    chunks: list[str] = []
    cur = ""
    for s in sentences:
        if len(s) > limit:
            if cur:
                chunks.append(cur)
                cur = ""
            # break long sentences at commas first, then by words
            pieces = re.split(r"(?<=,)\s+", s)
            sub = ""
            for p in pieces:
                if len(p) > limit:
                    if sub:
                        chunks.append(sub)
                        sub = ""
                    chunks.extend(_split_long(p, limit))
                elif sub and len(sub) + 1 + len(p) > limit:
                    chunks.append(sub)
                    sub = p
                else:
                    sub = f"{sub} {p}" if sub else p
            if sub:
                chunks.append(sub)
        elif cur and len(cur) + 1 + len(s) > limit:
            chunks.append(cur)
            cur = s
        else:
            cur = f"{cur} {s}" if cur else s
    if cur:
        chunks.append(cur)
    return chunks


def wrap_two_lines(text: str, width: int = LINE_CHARS) -> str:
    if len(text) <= width:
        return text
    words = text.split()
    best = None
    for i in range(1, len(words)):
        a, b = " ".join(words[:i]), " ".join(words[i:])
        score = max(len(a), len(b))
        if best is None or score < best[0]:
            best = (score, a, b)
    return f"{best[1]}\n{best[2]}" if best else text


def narration_segments(script: Script) -> list[dict]:
    """[{start, end, text, eventId}] in absolute video time, sorted."""
    rate = script.defaults.rate
    out = []
    t0 = 0.0

    def walk(events, base):
        for ev in events:
            n = ev.narration
            if n is not None and n.text.strip():
                length = narration_length(ev, rate)
                start = base + ev.start + n.offset
                out.append({"start": max(0.0, start), "end": max(0.0, start + length), "text": n.text.strip(), "eventId": ev.id})
            if ev.type == "group":
                walk(ev.children, base + ev.start)

    for scene in script.scenes:
        walk(scene.events, t0)
        t0 += scene.duration
    out.sort(key=lambda s: s["start"])
    return out


def build_srt(script: Script) -> str:
    cues: list[tuple[float, float, str]] = []
    for seg in narration_segments(script):
        chunks = split_cues(seg["text"])
        total = sum(len(c) for c in chunks) or 1
        dur = max(seg["end"] - seg["start"], 0.5)
        t = seg["start"]
        for c in chunks:
            d = dur * len(c) / total
            cues.append((t, t + d, c))
            t += d
    # avoid overlaps (YouTube shows overlapping cues stacked)
    lines = []
    for i, (s, e, c) in enumerate(cues):
        if i + 1 < len(cues):
            e = min(e, cues[i + 1][0] - 0.01) if cues[i + 1][0] > s else e
        e = max(e, s + 0.3)
        lines.append(f"{i + 1}\n{fmt_srt_time(s)} --> {fmt_srt_time(e)}\n{wrap_two_lines(c)}\n")
    return "\n".join(lines)


def chapters(script: Script) -> list[dict]:
    out = []
    t = 0.0
    for i, sc in enumerate(script.scenes):
        title = sc.title.strip() or f"Part {i + 1}"
        out.append({"time": fmt_chapter_time(0 if i == 0 else t), "seconds": round(t, 3), "title": title})
        t += sc.duration
    return out


def _keywords(script: Script) -> list[str]:
    text = " ".join([script.title, script.topic or ""] + [sc.title for sc in script.scenes])
    words = re.findall(r"[A-Za-z][A-Za-z0-9'+-]{1,}", text)
    seen, out = set(), []
    for w in words:
        lw = w.lower().strip("'-")
        if lw in STOPWORDS or len(lw) < 3 or lw in seen:
            continue
        seen.add(lw)
        out.append(lw)
    return out


def title_suggestions(script: Script) -> list[str]:
    title = script.title.strip() or "Lesson"
    topic = (script.topic or "").split(":")[0].strip()
    cands = [
        title,
        f"{title} - Step by Step",
        f"{title} | Explained Simply for Beginners",
        f"How to Understand {title}" if not title.lower().startswith(("how", "what", "why")) else f"{title} (Easy Explanation)",
    ]
    if topic and topic.lower() not in title.lower():
        cands.append(f"{topic}: {title}")
        cands.append(f"{topic} Tutorial - {title}")
    out, seen = [], set()
    for c in cands:
        c = c[:100]
        if c.lower() not in seen:
            seen.add(c.lower())
            out.append(c)
    return out


def tags(script: Script) -> list[str]:
    base = [script.title.strip()]
    if script.topic:
        base += [p.strip() for p in re.split(r"[:,;]", script.topic) if p.strip()]
    base += _keywords(script)
    base += ["step by step", "tutorial", "explained", "for beginners", "lesson"]
    out, seen, total = [], set(), 0
    for t in base:
        t = re.sub(r"[<>\"]", "", t).strip()
        if not t or t.lower() in seen or len(t) > 100:
            continue
        if total + len(t) + 1 > 480:
            break
        seen.add(t.lower())
        out.append(t)
        total += len(t) + 1
    return out


def image_credits(script: Script) -> list[str]:
    credits = []
    from .schema import iter_events

    for sc in script.scenes:
        for ev in iter_events(sc.events):
            if ev.type == "image":
                c = (ev.credit or "").strip()
                src = ev.sourceUrl or (ev.src if ev.src.startswith("http") else "")
                line = c or src
                if c and src:
                    line = f"{c} - {src}"
                if line and line not in credits:
                    credits.append(line)
    return credits


def description(script: Script) -> str:
    chaps = chapters(script)
    summary = (script.description or "").strip()
    if not summary:
        steps = [c["title"] for c in chaps]
        summary = f"In this lesson we go through {script.title} step by step" + (
            ": " + ", ".join(steps[:6]).lower() + "." if steps else "."
        )
    parts = [summary]
    if len(chaps) >= 3 and all(
        (chaps[i + 1]["seconds"] - chaps[i]["seconds"]) >= 10 for i in range(len(chaps) - 1)
    ):
        parts.append("Chapters:\n" + "\n".join(f"{c['time']} {c['title']}" for c in chaps))
    creds = image_credits(script)
    if creds:
        parts.append("Image credits:\n" + "\n".join(f"- {c}" for c in creds))
    hashtags = " ".join("#" + re.sub(r"[^A-Za-z0-9]", "", k.title()) for k in _keywords(script)[:3])
    if hashtags:
        parts.append(hashtags)
    return "\n\n".join(parts)


def youtube_package(script: Script) -> dict:
    return {
        "title": title_suggestions(script)[0],
        "titles": title_suggestions(script),
        "description": description(script),
        "chapters": [{"time": c["time"], "title": c["title"]} for c in chapters(script)],
        "tags": tags(script),
        "srt": build_srt(script),
    }


def srt_filename(script: Script) -> str:
    from .util import slugify

    return f"{slugify(script.title)}_{datetime.now():%Y%m%d-%H%M%S}.srt"
