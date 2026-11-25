"""Plain "steps" text format -> lesson script.

Format (one step per line)::

    # Solving 2x + 4 = 6                 <- starts a new scene (title)
    [yellow] 2x + 4 = 6 || Here is our equation.
    $2x = 6 - 4$ || Subtract four from both sides.
    eq: x = \\frac{2}{2} || Divide both sides by two.
    text: Remember! || A typeset (non-handwritten) note.
    || A narration-only step (nothing written).
    ---                                  <- clear the board
    [green] x = 1 || So x equals one.

* ``BOARD || NARRATION`` - either side is optional.
* Board prefixes: ``$...$`` or ``eq:`` -> equation (LaTeX), ``text:`` -> typeset text,
  anything else -> handwriting (write event).
* An optional colour tag ``[yellow]`` at the start of the board part.
* ``---`` clears the board (transition). Lines starting with ``//`` are comments.

Writing is laid out top-to-bottom from y=140; when the board is full a clear
(transition) is inserted automatically and writing continues at the top.
"""
from __future__ import annotations

import re

from .normalize import ValidationReport, auto_write_duration, validate

TOP_Y = 140
BOTTOM_Y = 980
LEFT_X = 160
MAX_WIDTH = 1600

_COLOR_TAG = re.compile(r"^\[\s*([a-zA-Z][a-zA-Z0-9_-]*|#[0-9a-fA-F]{3,8})\s*\]\s*")


_FENCE = re.compile(r"^```[a-zA-Z]*\s*")
_JSON_START = re.compile(r"^(\{|\[\s*[\{\[\"\]\d\-])")
_STEPS_MARKER = re.compile(r"(\|\||^\s*#\s|^\s*---\s*$)", re.MULTILINE)


def looks_like_json(text: str) -> bool:
    """True when the text starts with a JSON object/array (a `[yellow] ...` steps line does not count)."""
    return bool(_JSON_START.match(_FENCE.sub("", (text or "").strip())))


def looks_like_steps(text: str) -> bool:
    """Plain steps format: not JSON, and uses `||`, `# Scene` lines or `---` separators."""
    return not looks_like_json(text) and bool(_STEPS_MARKER.search(text or ""))


def _take_color(s: str) -> tuple[str | None, str]:
    m = _COLOR_TAG.match(s)
    if m:
        c = m.group(1)
        return (c.lower() if not c.startswith("#") else c), s[m.end() :].strip()
    return None, s


def _fit_font(text: str, base: float, char_w: float) -> float:
    est = max(1, len(text)) * base * char_w
    if est <= MAX_WIDTH:
        return base
    return max(32.0, round(base * MAX_WIDTH / est))


def parse_steps(text: str, title: str | None = None, seconds_per_char: float = 0.09) -> dict:
    """Parse the steps format into raw script data (not yet validated)."""
    scenes: list[dict] = []
    scene: dict | None = None
    y = TOP_Y
    counter = {"n": 0}

    def new_scene(t: str) -> dict:
        nonlocal y
        sc = {"id": f"scene_{len(scenes) + 1}", "title": t, "events": []}
        scenes.append(sc)
        y = TOP_Y
        return sc

    def next_id(sc: dict) -> str:
        counter["n"] += 1
        return f"{sc['id']}_s{counter['n']}"

    def clear(sc: dict, narration: str | None = None) -> None:
        nonlocal y
        ev = {"id": next_id(sc), "type": "transition", "style": "clear", "duration": 0.6}
        if narration:
            ev["narration"] = narration
        sc["events"].append(ev)
        y = TOP_Y

    for raw_line in (text or "").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("//"):
            continue
        if line.startswith("#"):
            heading = line.lstrip("#").strip()
            scene = new_scene(heading or f"Scene {len(scenes) + 1}")
            continue
        if scene is None:
            scene = new_scene(title or "Scene 1")
        if re.fullmatch(r"-{3,}", line):
            if scene["events"]:
                clear(scene)
            continue
        if re.fullmatch(r"-{3,}\s*\|\|.*", line):
            clear(scene, line.split("||", 1)[1].strip() or None)
            continue

        if "||" in line:
            board, narration = (part.strip() for part in line.split("||", 1))
        else:
            board, narration = line, ""

        if not board:
            if narration:
                scene["events"].append({"id": next_id(scene), "type": "narration", "narration": narration})
            continue

        color, board = _take_color(board)
        low = board.lower()
        if low.startswith("eq:"):
            kind, content = "equation", board[3:].strip()
        elif len(board) >= 2 and board.startswith("$") and board.endswith("$"):
            kind, content = "equation", board.strip("$").strip()
        elif low.startswith("text:"):
            kind, content = "text", board[5:].strip()
        elif low.startswith("write:"):
            kind, content = "write", board[6:].strip()
        else:
            kind, content = "write", board
        if color is None:
            color, content = _take_color(content)
        if not content:
            if narration:
                scene["events"].append({"id": next_id(scene), "type": "narration", "narration": narration})
            continue

        if kind == "equation":
            size = _fit_font(re.sub(r"\\[a-zA-Z]+", "x", content), 64, 0.5)
            spacing = size * 1.75
        elif kind == "text":
            size = _fit_font(content, 56, 0.5)
            spacing = size * 1.6
        else:
            size = _fit_font(content, 72, 0.52)
            spacing = size * 1.53  # ~110 px for 72 px handwriting

        if y + spacing > BOTTOM_Y and scene["events"]:
            clear(scene)

        ev: dict = {"id": next_id(scene), "type": kind, "position": {"x": LEFT_X, "y": round(y)}, "fontSize": size}
        if kind == "equation":
            ev["latex"] = content
            ev["duration"] = auto_write_duration(re.sub(r"\\[a-zA-Z]+", "x", content), seconds_per_char)
        elif kind == "text":
            ev["content"] = content
            ev["maxWidth"] = MAX_WIDTH
            ev["duration"] = 0.8
        else:
            ev["content"] = content
            ev["duration"] = auto_write_duration(content, seconds_per_char)
        if color:
            ev["color"] = color
        if narration:
            ev["narration"] = narration
        scene["events"].append(ev)
        y += spacing

    # A "---" right before a new "# Scene" (or at the very end) would only wipe the last step early
    # and leave a black gap: every scene already starts on a clean board. Keep it only when narrated.
    for sc in scenes:
        while sc["events"] and sc["events"][-1]["type"] == "transition" and not sc["events"][-1].get("narration"):
            sc["events"].pop()

    if not scenes:
        scenes.append({"id": "scene_1", "title": title or "Scene 1", "events": []})
    return {"title": title or scenes[0]["title"] or "Untitled lesson", "scenes": scenes}


def steps_to_script(text: str, title: str | None = None) -> ValidationReport:
    """Parse + validate. Returns a ValidationReport (with the retimed script)."""
    if not (text or "").strip():
        return ValidationReport(ok=False, errors=[{"path": "(text)", "message": "the steps text is empty"}])
    data = parse_steps(text, title)
    return validate(data)
