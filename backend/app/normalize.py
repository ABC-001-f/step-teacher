"""Lenient import of lesson scripts pasted from an external AI (or hand written).

Pipeline: ``extract_json`` (text -> Python data) -> ``normalize_raw`` (fix common
shape mistakes, fill ids/durations, collect warnings) -> Pydantic validation ->
reference check -> ``timing.retime_script``.  ``validate`` runs the whole pipeline
and returns a :class:`ValidationReport`.
"""
from __future__ import annotations

import copy
import difflib
import json
import re
import typing
from dataclasses import dataclass, field
from typing import Any

from pydantic import BaseModel, ValidationError

from . import schema as S
from .schema import EFFECT_PRESETS, EVENT_TYPES, Script, iter_events
from .timing import retime_script
from .util import dump_script


# --------------------------------------------------------------------------- report


@dataclass
class ValidationReport:
    ok: bool
    errors: list[dict] = field(default_factory=list)  # [{path, message}]
    warnings: list[str] = field(default_factory=list)
    script: dict | None = None
    model: Script | None = None  # the validated (retimed) Script object, not serialised

    def to_dict(self) -> dict:
        return {"ok": self.ok, "errors": self.errors, "warnings": self.warnings, "script": self.script}


class JsonExtractError(ValueError):
    def __init__(self, message: str, line: int | None = None, col: int | None = None):
        self.line, self.col = line, col
        where = f" (line {line}, column {col})" if line is not None else ""
        super().__init__(f"{message}{where}")


# --------------------------------------------------------------------------- JSON extraction

_FENCE = re.compile(r"```[ \t]*([a-zA-Z0-9_-]*)[^\n]*\n(.*?)(?:```|\Z)", re.S)


def _line_col(text: str, pos: int) -> tuple[int, int]:
    line = text.count("\n", 0, pos) + 1
    col = pos - (text.rfind("\n", 0, pos) + 1) + 1
    return line, col


def _match_bracket(text: str, start: int) -> int | None:
    """Index of the bracket closing ``text[start]`` (string aware), or None."""
    stack: list[str] = []
    pairs = {"{": "}", "[": "]"}
    in_str = False
    esc = False
    i = start
    n = len(text)
    while i < n:
        ch = text[i]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
        else:
            if ch == '"':
                in_str = True
            elif ch == "/" and i + 1 < n and text[i + 1] == "/":
                nl = text.find("\n", i)
                i = n if nl < 0 else nl
                continue
            elif ch == "/" and i + 1 < n and text[i + 1] == "*":
                end = text.find("*/", i + 2)
                i = n if end < 0 else end + 2
                continue
            elif ch in pairs:
                stack.append(pairs[ch])
            elif ch in "}]":
                if not stack or stack[-1] != ch:
                    return None
                stack.pop()
                if not stack:
                    return i
        i += 1
    return None


def _clean_json(text: str) -> str:
    """Blank out comments and trailing commas (keeping offsets so errors map back)."""
    out = list(text)
    n = len(text)
    i = 0
    in_str = False
    esc = False
    last_sig: int | None = None  # index of last significant (non-space) char outside strings
    while i < n:
        ch = text[i]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
                last_sig = i
            elif ch in "\n\r":
                out[i] = " "  # raw newline inside a string is invalid JSON; AIs sometimes do it
            i += 1
            continue
        if ch == '"':
            in_str = True
            i += 1
            continue
        if ch == "/" and i + 1 < n and text[i + 1] == "/":
            j = text.find("\n", i)
            j = n if j < 0 else j
            for k in range(i, j):
                out[k] = " "
            i = j
            continue
        if ch == "/" and i + 1 < n and text[i + 1] == "*":
            j = text.find("*/", i + 2)
            j = n if j < 0 else j + 2
            for k in range(i, j):
                if out[k] not in "\n":
                    out[k] = " "
            i = j
            continue
        if ch in "}]" and last_sig is not None and out[last_sig] == ",":
            out[last_sig] = " "
        if not ch.isspace():
            last_sig = i
        i += 1
    return "".join(out)


def extract_json(text: str) -> Any:
    """Parse JSON out of an AI reply: strips code fences and prose, tolerates trailing
    commas and ``//`` / ``/* */`` comments.  Raises :class:`JsonExtractError` with the
    line/column (in the pasted text) on failure."""
    if text is None:
        raise JsonExtractError("no text given")
    original = text.lstrip("﻿")
    if not original.strip():
        raise JsonExtractError("the text is empty")

    # Prefer the content of a ``` fence that contains JSON.
    base_offset = 0
    body = original
    for m in _FENCE.finditer(original):
        inner = m.group(2)
        if "{" in inner or "[" in inner:
            body = inner
            base_offset = m.start(2)
            break

    starts = [p for p in (body.find("{"), body.find("[")) if p >= 0]
    if not starts:
        raise JsonExtractError("no JSON object or array found (expected text starting with '{' or '[')")
    start = min(starts)
    end = _match_bracket(body, start)
    if end is None:
        closer = "}" if body[start] == "{" else "]"
        last = body.rfind(closer)
        end = last if last > start else len(body) - 1
    snippet = body[start : end + 1]
    cleaned = _clean_json(snippet)
    # Typographic quotes used as JSON quotes (outside strings this is never valid JSON).
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError as exc:
        fixed = cleaned.replace("“", '"').replace("”", '"')
        if fixed != cleaned:
            try:
                return json.loads(fixed)
            except json.JSONDecodeError:
                pass
        line, col = _line_col(original, base_offset + start + exc.pos)
        bad_line = original.splitlines()[line - 1] if original.splitlines() else ""
        hint = f" near: {bad_line.strip()[:80]!r}" if bad_line.strip() else ""
        if exc.msg.startswith("Expecting") and exc.pos >= len(cleaned) - 1:
            msg = "the JSON is incomplete (was the AI reply cut off?)"
        else:
            msg = f"invalid JSON: {exc.msg}{hint}"
        raise JsonExtractError(msg, line, col) from None


# --------------------------------------------------------------------------- model introspection


def _event_classes() -> dict[str, type[BaseModel]]:
    union = typing.get_args(S.Event)[0]
    out: dict[str, type[BaseModel]] = {}
    for cls in typing.get_args(union):
        tp = cls.model_fields["type"].annotation
        out[typing.get_args(tp)[0]] = cls
    return out


EVENT_CLASSES = _event_classes()


def _known_keys(cls: type[BaseModel]) -> set[str]:
    keys = set()
    for name, f in cls.model_fields.items():
        keys.add(name)
        if f.alias:
            keys.add(f.alias)
    return keys


_SCRIPT_KEYS = _known_keys(Script)
_SCENE_KEYS = _known_keys(S.Scene)
_EVENT_KEYS = {t: _known_keys(c) for t, c in EVENT_CLASSES.items()}

TYPE_ALIASES = {
    "handwrite": "write", "handwriting": "write", "writing": "write", "draw_text": "write",
    "math": "equation", "latex": "equation", "formula": "equation", "eq": "equation", "maths": "equation",
    "title": "text", "label": "text", "caption": "text", "typed": "text",
    "clear": "transition", "clear_board": "transition", "clearboard": "transition", "wipe": "transition",
    "remove": "erase", "delete": "erase",
    "voice": "narration", "speak": "narration", "say": "narration", "voiceover": "narration", "speech": "narration",
    "wait": "pause", "delay": "pause",
    "box": "rectangle", "rect": "rectangle", "square": "rectangle",
    "draw": "freehand", "path": "freehand", "sketch": "freehand",
    "picture": "image", "img": "image", "photo": "image",
    "chart": "graph", "plot": "graph", "numberline": "graph", "number_line": "graph",
    "flowchart": "diagram", "molecule": "diagram",
    "ellipse": "circle", "ring": "circle",
    "vector": "arrow", "mark": "highlight", "emphasize": "highlight",
    "zoom": "scale", "translate": "move",
}

_COLOR_KEYS = ("color", "fill", "labelColor", "axisColor")


# --------------------------------------------------------------------------- normalisation helpers


def _num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _pt(v):
    if isinstance(v, (list, tuple)) and len(v) == 2 and all(_num(x) for x in v):
        return {"x": v[0], "y": v[1]}
    return v


def _size(v):
    if isinstance(v, (list, tuple)) and len(v) == 2 and all(_num(x) for x in v):
        return {"width": v[0], "height": v[1]}
    return v


def _box(v):
    if isinstance(v, (list, tuple)) and len(v) == 4 and all(_num(x) for x in v):
        return {"x": v[0], "y": v[1], "width": v[2], "height": v[3]}
    return v


def _lower_color(v):
    if isinstance(v, str) and re.match(r"^[A-Za-z][A-Za-z0-9_-]*$", v.strip()):
        return v.strip().lower()
    return v


def _strip_math_delims(latex: str) -> str:
    s = latex.strip()
    for a, b in (("$$", "$$"), ("\\[", "\\]"), ("\\(", "\\)"), ("$", "$")):
        if len(s) > len(a) + len(b) and s.startswith(a) and s.endswith(b):
            return s[len(a) : len(s) - len(b)].strip()
    return s


def auto_write_duration(chars: str, seconds_per_char: float) -> float:
    n = len("".join(str(chars).split()))
    return round(min(12.0, max(0.6, n * seconds_per_char)), 2)


class _Ctx:
    def __init__(self, spc: float):
        self.spc = spc
        self.warnings: list[str] = []
        self.errors: list[dict] = []
        self.used_ids: set[str] = set()
        self.counter = 0

    def unique(self, wanted: str, path: str, kind: str = "event") -> str:
        if wanted not in self.used_ids:
            self.used_ids.add(wanted)
            return wanted
        i = 2
        while f"{wanted}_{i}" in self.used_ids:
            i += 1
        new = f"{wanted}_{i}"
        self.used_ids.add(new)
        self.warnings.append(f"{path}: duplicate {kind} id {wanted!r} renamed to {new!r}")
        return new

    def fresh(self, prefix: str) -> str:
        while True:
            self.counter += 1
            cand = f"{prefix}{self.counter}"
            if cand not in self.used_ids:
                self.used_ids.add(cand)
                return cand


def _collect_ids(events: list, into: set[str]) -> None:
    for ev in events or []:
        if isinstance(ev, dict):
            if isinstance(ev.get("id"), (str, int)) and str(ev["id"]).strip():
                into.add(str(ev["id"]).strip())
            if isinstance(ev.get("children"), list):
                _collect_ids(ev["children"], into)


_EFFECT_KEYS = {k.lower(): k for k in EFFECT_PRESETS}
_EFFECT_ALIASES = {
    "fade": "fadeIn", "appear": "fadeIn", "zoom": "zoomIn", "slide": "slideIn", "pop": "popIn", "glow": "glowPulse",
    "highlight": "glowPulse", "erase": "chalkErase", "chalk": "chalkErase", "write": "handwriting",
    "pen": "handwriting", "penwriting": "handwriting", "draw": "strokeDraw", "circle": "circleEmphasis",
    "underline": "underlineEmphasis", "neon": "neonGlow", "glitch": "glitchIn", "float": "floating",
    "trail": "motionTrail", "flip": "flip3d", "rotate": "rotate3d", "orbiting": "orbit",
}


def _effect_type(raw: Any) -> str:
    key = re.sub(r"[\s_\-]+", "", str(raw)).lower()
    if key in _EFFECT_KEYS:
        return _EFFECT_KEYS[key]
    return _EFFECT_ALIASES.get(key, str(raw).strip())


def _normalize_effects(value: Any, path: str, ctx: "_Ctx") -> list:
    """Accept "fadeIn", ["fadeIn", {"type": "glow pulse"}], or full effect objects."""
    if value is None:
        return []
    if not isinstance(value, list):
        value = [value]
    out = []
    for i, eff in enumerate(value):
        if isinstance(eff, str):
            eff = {"type": eff}
        if not isinstance(eff, dict):
            ctx.warnings.append(f"{path}[{i}]: ignored (an effect must be a name or an object)")
            continue
        eff = dict(eff)
        if "type" not in eff:
            for k in ("name", "effect", "preset"):
                if k in eff:
                    eff["type"] = eff.pop(k)
                    break
        if "type" not in eff:
            ctx.warnings.append(f"{path}[{i}]: ignored (missing effect 'type')")
            continue
        new_type = _effect_type(eff["type"])
        if new_type != eff["type"] and new_type in EFFECT_PRESETS:
            ctx.warnings.append(f"{path}[{i}].type: {eff['type']!r} interpreted as {new_type!r}")
        eff["type"] = new_type
        if "to" in eff and not _num(eff["to"]):
            eff["to"] = _pt(eff["to"])
        elif "to" in eff and _num(eff["to"]):
            eff.setdefault("toValue", eff.pop("to"))
        if "from" in eff and _num(eff["from"]):
            eff.setdefault("fromValue", eff.pop("from"))
        if isinstance(eff.get("path"), list):
            eff["path"] = [_pt(p) for p in eff["path"]]
        if eff.get("repeat") in ("infinite", "forever", "loop", True):
            eff["repeat"] = -1
        if isinstance(eff.get("color"), str):
            eff["color"] = _lower_color(eff["color"])
        out.append(eff)
    return out


def _normalize_event(ev: Any, path: str, ctx: _Ctx, id_prefix: str) -> dict | None:
    if isinstance(ev, str):
        # A bare string in the event list: treat as handwriting.
        ctx.warnings.append(f"{path}: plain string turned into a write event")
        ev = {"type": "write", "content": ev}
    if not isinstance(ev, dict):
        ctx.errors.append({"path": path, "message": f"an event must be an object, got {type(ev).__name__}"})
        return None
    ev = dict(ev)

    # ---- type
    raw_type = ev.get("type")
    if raw_type is None:
        guess = None
        if "latex" in ev:
            guess = "equation"
        elif "content" in ev or "segments" in ev:
            guess = "write"
        elif set(ev.keys()) <= {"id", "narration", "start", "duration", "sync", "dependsOn", "gap", "label"} and "narration" in ev:
            guess = "narration"
        if guess:
            ctx.warnings.append(f"{path}: missing 'type', assumed {guess!r}")
            ev["type"] = guess
        else:
            ctx.errors.append({"path": f"{path}.type", "message": "missing event 'type' (one of: " + ", ".join(EVENT_TYPES) + ")"})
            return None
    t = str(ev["type"]).strip().lower().replace("-", "_").replace(" ", "_")
    if t not in EVENT_CLASSES:
        if t in TYPE_ALIASES:
            new_t = TYPE_ALIASES[t]
            ctx.warnings.append(f"{path}.type: {ev['type']!r} interpreted as {new_t!r}")
            if t in ("numberline", "number_line") and "kind" not in ev:
                ev["kind"] = "numberline"
            if t in ("flowchart", "molecule") and "kind" not in ev:
                ev["kind"] = t
            t = new_t
        else:
            close = difflib.get_close_matches(t, EVENT_TYPES, n=1, cutoff=0.5)
            hint = f" Did you mean {close[0]!r}?" if close else ""
            ctx.errors.append(
                {
                    "path": f"{path}.type",
                    "message": f"unknown event type {ev['type']!r}.{hint} Valid types: " + ", ".join(EVENT_TYPES),
                }
            )
            return None
    ev["type"] = t

    # ---- id
    raw_id = ev.get("id")
    if raw_id is None or (isinstance(raw_id, str) and not raw_id.strip()):
        ev["id"] = ctx.fresh(id_prefix)
    else:
        ev["id"] = ctx.unique(str(raw_id).strip(), path)

    # ---- common shape fixes
    if "x" in ev and "y" in ev and "position" not in ev and _num(ev.get("x")) and _num(ev.get("y")):
        ev["position"] = {"x": ev.pop("x"), "y": ev.pop("y")}
    for key in ("position", "by"):
        if key in ev:
            ev[key] = _pt(ev[key])
    if t in ("arrow", "line", "move"):
        for key in ("from", "from_", "to"):
            if key in ev:
                ev[key] = _pt(ev[key])
    if "size" in ev:
        ev["size"] = _size(ev["size"])
    elif t in ("rectangle", "image", "graph") and _num(ev.get("width")) and _num(ev.get("height")):
        ev["size"] = {"width": ev.pop("width"), "height": ev.pop("height")}
    if "box" in ev:
        ev["box"] = _box(ev["box"])
    if t == "freehand" and isinstance(ev.get("points"), list):
        ev["points"] = [_pt(p) for p in ev["points"]]
    if "effects" in ev or "effect" in ev:
        ev["effects"] = _normalize_effects(ev.pop("effects", None) or ev.pop("effect", None), f"{path}.effects", ctx)
    for key in ("say", "speech", "voiceover"):
        if key in ev and "narration" not in ev:
            ev["narration"] = ev.pop(key)
    n = ev.get("narration")
    if isinstance(n, list):
        ev["narration"] = " ".join(str(x) for x in n if x)
    if isinstance(ev.get("dependsOn"), list):
        ev["dependsOn"] = [str(d) for d in ev["dependsOn"]]
    if isinstance(ev.get("targets"), list):
        ev["targets"] = [str(d) for d in ev["targets"]]
    for key in _COLOR_KEYS:
        if key in ev:
            ev[key] = _lower_color(ev[key])

    # ---- type specific
    if t == "write":
        if not ev.get("content") and isinstance(ev.get("text"), str):
            ev["content"] = ev.pop("text")
        if isinstance(ev.get("segments"), list):
            segs = []
            for s in ev["segments"]:
                if isinstance(s, str):
                    s = {"text": s}
                elif isinstance(s, dict):
                    s = dict(s)
                    if "text" not in s and "content" in s:
                        s["text"] = s.pop("content")
                    if "color" in s:
                        s["color"] = _lower_color(s["color"])
                segs.append(s)
            ev["segments"] = segs
        if "duration" not in ev:
            chars = ev.get("content") or "".join(
                str(s.get("text", "")) for s in ev.get("segments") or [] if isinstance(s, dict)
            )
            ev["duration"] = auto_write_duration(chars, ctx.spc)
    elif t == "text":
        if not ev.get("content") and isinstance(ev.get("text"), str):
            ev["content"] = ev.pop("text")
    elif t == "equation":
        if not ev.get("latex"):
            for alt in ("content", "text", "tex"):
                if isinstance(ev.get(alt), str) and ev[alt].strip():
                    ev["latex"] = ev.pop(alt)
                    break
        if isinstance(ev.get("latex"), str):
            ev["latex"] = _strip_math_delims(ev["latex"])
        if isinstance(ev.get("parts"), list):
            parts = []
            for p in ev["parts"]:
                if isinstance(p, str):
                    p = {"latex": p}
                elif isinstance(p, dict):
                    p = dict(p)
                    if "latex" not in p:
                        for alt in ("content", "text", "tex"):
                            if alt in p:
                                p["latex"] = p.pop(alt)
                                break
                    if "color" in p:
                        p["color"] = _lower_color(p["color"])
                if isinstance(p, dict) and isinstance(p.get("latex"), str):
                    p["latex"] = _strip_math_delims(p["latex"])
                parts.append(p)
            ev["parts"] = parts
        if "duration" not in ev:
            chars = ev.get("latex") or "".join(
                str(p.get("latex", "")) for p in ev.get("parts") or [] if isinstance(p, dict)
            )
            chars = re.sub(r"\\[a-zA-Z]+", "x", str(chars))  # \frac counts as one stroke-ish unit
            ev["duration"] = auto_write_duration(chars, ctx.spc)
    elif t == "graph":
        for key in ("xRange", "yRange"):
            v = ev.get(key)
            if isinstance(v, dict) and "min" in v and "max" in v:
                ev[key] = [v["min"], v["max"]]
        if isinstance(ev.get("functions"), list):
            ev["functions"] = [{"expr": f} if isinstance(f, str) else f for f in ev["functions"]]
        if isinstance(ev.get("points"), list):
            ev["points"] = [
                {"x": p[0], "y": p[1]} if isinstance(p, (list, tuple)) and len(p) == 2 else p for p in ev["points"]
            ]
        for coll in ("functions", "points", "series", "shade", "lines", "bars"):
            if isinstance(ev.get(coll), list):
                for item in ev[coll]:
                    if isinstance(item, dict) and "color" in item:
                        item["color"] = _lower_color(item["color"])
    elif t == "diagram":
        if isinstance(ev.get("nodes"), list):
            for nd in ev["nodes"]:
                if isinstance(nd, dict):
                    if "id" in nd:
                        nd["id"] = str(nd["id"])
                    if "color" in nd:
                        nd["color"] = _lower_color(nd["color"])
        if isinstance(ev.get("edges"), list):
            for ed in ev["edges"]:
                if isinstance(ed, dict):
                    for k in ("from", "to"):
                        if k in ed and not isinstance(ed[k], str):
                            ed[k] = str(ed[k])
                    if "color" in ed:
                        ed["color"] = _lower_color(ed["color"])
                    if isinstance(ed.get("style"), str):
                        ed["style"] = ed["style"].lower()
    elif t == "group":
        children = ev.get("children")
        if children is None:
            ev["children"] = []
        elif not isinstance(children, list):
            ctx.errors.append({"path": f"{path}.children", "message": "'children' must be a list of events"})
        else:
            out = []
            for j, ch in enumerate(children):
                c = _normalize_event(ch, f"{path}.children[{j}]", ctx, id_prefix)
                if c is not None:
                    out.append(c)
            ev["children"] = out
    elif t in ("highlight", "underline", "circle"):
        if "target" not in ev and isinstance(ev.get("targets"), list) and ev["targets"]:
            ev["target"] = str(ev.pop("targets")[0])
    if t in ("erase", "move", "scale", "fade") and "targets" not in ev and isinstance(ev.get("target"), str):
        ev["targets"] = [ev.pop("target")]

    # ---- unknown keys (after the conversions above)
    known = _EVENT_KEYS[t]
    for k in list(ev.keys()):
        if k not in known:
            ctx.warnings.append(f"{path}: unknown key {k!r} ignored")
    return ev


def normalize_raw(data: Any) -> tuple[dict, list[str], list[dict]]:
    """Fix the shape of raw (parsed) script data.

    Returns ``(data, warnings, errors)``; errors use the same ``{path, message}`` form as
    validation errors.  The input is not modified.
    """
    data = copy.deepcopy(data)
    warnings: list[str] = []

    # unwrap {"script": {...}} / {"lesson": {...}}
    if isinstance(data, dict) and "scenes" not in data and "events" not in data and len(data) == 1:
        (k, v), = data.items()
        if isinstance(v, (dict, list)):
            warnings.append(f"unwrapped top-level key {k!r}")
            data = v

    if isinstance(data, list):
        if data and all(isinstance(x, dict) and "events" in x for x in data):
            data = {"scenes": data}
            warnings.append("top-level list treated as the list of scenes")
        else:
            data = {"scenes": [{"events": data}]}
            warnings.append("top-level list treated as the events of a single scene")
    if not isinstance(data, dict):
        return {}, warnings, [{"path": "(root)", "message": "the script must be a JSON object with 'scenes'"}]

    if "scenes" not in data and "events" in data:
        scene = {"events": data.pop("events")}
        for k in ("id", "title", "tail", "minDuration", "background", "notes", "transition"):
            if k in data and k not in _SCRIPT_KEYS:
                scene[k] = data.pop(k)
        if "title" in data:
            scene.setdefault("title", data["title"])
        data["scenes"] = [scene]
        warnings.append("script had 'events' but no 'scenes': wrapped them in one scene")

    for k in list(data.keys()):
        if k not in _SCRIPT_KEYS:
            warnings.append(f"unknown top-level key {k!r} ignored")

    defaults = data.get("defaults") if isinstance(data.get("defaults"), dict) else {}
    spc = defaults.get("writeSecondsPerChar", 0.09)
    if not _num(spc) or spc <= 0:
        spc = 0.09
    ctx = _Ctx(float(spc))
    ctx.warnings = warnings

    if isinstance(data.get("palette"), dict):
        data["palette"] = {str(k).strip().lower(): v for k, v in data["palette"].items()}
    if isinstance(data.get("canvas"), dict) and "background" in data["canvas"]:
        data["canvas"]["background"] = _lower_color(data["canvas"]["background"])

    scenes = data.get("scenes")
    if not isinstance(scenes, list):
        ctx.errors.append({"path": "scenes", "message": "'scenes' must be a list"})
        return data, warnings, ctx.errors

    # Collect explicit ids first so generated ids never clash with later explicit ones.
    explicit: set[str] = set()
    for sc in scenes:
        if isinstance(sc, dict):
            _collect_ids(sc.get("events"), explicit)
    scene_ids: set[str] = set()
    out_scenes = []
    for i, sc in enumerate(scenes):
        path = f"scenes[{i}]"
        if not isinstance(sc, dict):
            ctx.errors.append({"path": path, "message": "a scene must be an object with 'events'"})
            continue
        sc = dict(sc)
        sid = sc.get("id")
        if sid is None or not str(sid).strip():
            n = i + 1
            while f"scene_{n}" in scene_ids:
                n += 1
            sid = f"scene_{n}"
        sid = str(sid).strip()
        if sid in scene_ids:
            k = 2
            while f"{sid}_{k}" in scene_ids:
                k += 1
            warnings.append(f"{path}: duplicate scene id {sid!r} renamed to {sid}_{k!s}")
            sid = f"{sid}_{k}"
        scene_ids.add(sid)
        sc["id"] = sid
        if "name" in sc and "title" not in sc:
            sc["title"] = sc.pop("name")
        for k in list(sc.keys()):
            if k not in _SCENE_KEYS and k != "name":
                warnings.append(f"{path}: unknown key {k!r} ignored")
        if isinstance(sc.get("transition"), str):
            sc["transition"] = {"type": sc["transition"]}
        if isinstance(sc.get("background"), str):
            sc["background"] = _lower_color(sc["background"])
        events = sc.get("events", [])
        if events is None:
            events = []
        if not isinstance(events, list):
            ctx.errors.append({"path": f"{path}.events", "message": "'events' must be a list"})
            continue
        out_events = []
        prefix = f"{sid}_e"
        for j, ev in enumerate(events):
            # generated ids ("<scene>_e<n>") avoid ids that appear explicitly anywhere
            e = _normalize_event(ev, f"{path}.events[{j}]", _ExplicitAware(ctx, explicit), prefix)
            if e is not None:
                out_events.append(e)
        sc["events"] = out_events
        out_scenes.append(sc)
    data["scenes"] = out_scenes
    return data, ctx.warnings, ctx.errors


class _ExplicitAware:
    """Proxy around _Ctx making generated ids avoid ids that appear explicitly later."""

    def __init__(self, ctx: _Ctx, explicit: set[str]):
        self._ctx = ctx
        self._explicit = explicit

    def __getattr__(self, name):
        return getattr(self._ctx, name)

    def fresh(self, prefix: str) -> str:
        while True:
            self._ctx.counter += 1
            cand = f"{prefix}{self._ctx.counter}"
            if cand not in self._ctx.used_ids and cand not in self._explicit:
                self._ctx.used_ids.add(cand)
                return cand

    def unique(self, wanted: str, path: str, kind: str = "event") -> str:
        return self._ctx.unique(wanted, path, kind)


# --------------------------------------------------------------------------- validation


def _format_loc(loc: tuple, data: Any) -> tuple[str, str | None]:
    """Turn a Pydantic error location into ``scenes[0].events[2].fontSize``.

    Discriminator tags (the event type inserted by tagged unions) are dropped. Returns
    the path and the id of the innermost event (for context)."""
    parts: list[str] = []
    cur = data
    event_id = None
    prev = None
    skip_next_tag = False
    for item in loc:
        if skip_next_tag and isinstance(item, str) and item in EVENT_CLASSES:
            skip_next_tag = False
            prev = item
            continue
        skip_next_tag = False
        if isinstance(item, int):
            parts.append(f"[{item}]")
            if isinstance(cur, list) and 0 <= item < len(cur):
                cur = cur[item]
            else:
                cur = None
            if prev in ("events", "children"):
                skip_next_tag = True
                if isinstance(cur, dict) and cur.get("id"):
                    event_id = str(cur["id"])
        else:
            item_s = str(item)
            if item_s.startswith("function-") or item_s.startswith("tagged-union["):
                prev = item
                continue
            parts.append(("." if parts else "") + item_s)
            cur = cur.get(item_s) if isinstance(cur, dict) else None
        prev = item
    return ("".join(parts) or "(root)"), event_id


def pydantic_errors(exc: ValidationError, data: Any) -> list[dict]:
    out = []
    seen = set()
    for err in exc.errors(include_url=False):
        path, eid = _format_loc(tuple(err.get("loc", ())), data)
        msg = str(err.get("msg", "invalid value"))
        for prefix in ("Value error, ", "Assertion failed, "):
            if msg.startswith(prefix):
                msg = msg[len(prefix) :]
        if err.get("type") == "missing":
            msg = "required field is missing"
        elif err.get("type") == "union_tag_invalid":
            msg = "unknown event type; valid types: " + ", ".join(EVENT_TYPES)
        if eid:
            msg = f"{msg} (event {eid!r})"
        key = (path, msg)
        if key in seen:
            continue
        seen.add(key)
        out.append({"path": path, "message": msg})
    return out


def check_references(script: Script) -> tuple[list[dict], list[str]]:
    """dependsOn / targets / target must refer to existing events (group children included)."""
    errors: list[dict] = []
    warnings: list[str] = []
    all_events = {}
    for scene in script.scenes:
        for ev in iter_events(scene.events):
            all_events[ev.id] = ev

    def check_ref(ref: str, path: str, kind: str):
        base, _, idx = ref.partition("#")
        target = all_events.get(base)
        if target is None:
            close = difflib.get_close_matches(base, list(all_events), n=1, cutoff=0.6)
            hint = f" Did you mean {close[0]!r}?" if close else ""
            errors.append({"path": path, "message": f"{kind} refers to unknown event {base!r}.{hint}"})
            return
        if idx:
            if not idx.isdigit():
                errors.append({"path": path, "message": f"bad part index in {ref!r}: use 'event_id#N' with N a number"})
                return
            n = int(idx)
            pieces = None
            if target.type == "write":
                pieces = target.segments
            elif target.type == "equation":
                pieces = target.parts
            if pieces is None:
                warnings.append(f"{path}: {ref!r} uses a part index but {base!r} has no segments/parts (whole event used)")
            elif n >= len(pieces):
                errors.append(
                    {"path": path, "message": f"{ref!r}: event {base!r} has only {len(pieces)} parts (indexes start at 0)"}
                )

    def walk(events, path):
        for j, ev in enumerate(events):
            p = f"{path}[{j}]"
            for k, dep in enumerate(ev.dependsOn):
                if dep not in all_events:
                    close = difflib.get_close_matches(dep, list(all_events), n=1, cutoff=0.6)
                    hint = f" Did you mean {close[0]!r}?" if close else ""
                    errors.append({"path": f"{p}.dependsOn[{k}]", "message": f"dependsOn refers to unknown event {dep!r}.{hint}"})
                elif dep == ev.id:
                    errors.append({"path": f"{p}.dependsOn[{k}]", "message": "an event cannot depend on itself"})
            for k, ref in enumerate(getattr(ev, "targets", None) or []):
                check_ref(ref, f"{p}.targets[{k}]", "target")
            tgt = getattr(ev, "target", None)
            if isinstance(tgt, str) and tgt:
                check_ref(tgt, f"{p}.target", "target")
            if ev.type == "group":
                walk(ev.children, f"{p}.children")

    for i, scene in enumerate(script.scenes):
        walk(scene.events, f"scenes[{i}].events")
    return errors, warnings


def validate(source: str | dict | list | Script, *, retime: bool = True) -> ValidationReport:
    """Full lenient validation; returns a report with the retimed script on success."""
    warnings: list[str] = []
    if isinstance(source, Script):
        source = dump_script(source)
    if isinstance(source, str):
        try:
            data = extract_json(source)
        except JsonExtractError as exc:
            path = f"line {exc.line}, column {exc.col}" if exc.line is not None else "(json)"
            return ValidationReport(ok=False, errors=[{"path": path, "message": str(exc)}])
    else:
        data = source

    data, w, errors = normalize_raw(data)
    warnings.extend(w)
    if errors:
        return ValidationReport(ok=False, errors=errors, warnings=warnings)

    try:
        script = Script.model_validate(data)
    except ValidationError as exc:
        return ValidationReport(ok=False, errors=pydantic_errors(exc, data), warnings=warnings)

    ref_errors, ref_warnings = check_references(script)
    warnings.extend(ref_warnings)
    if ref_errors:
        return ValidationReport(ok=False, errors=ref_errors, warnings=warnings)

    if not any(scene.events for scene in script.scenes):
        warnings.append("the script has no events yet")
    if retime:
        retime_script(script)
    return ValidationReport(ok=True, errors=[], warnings=warnings, script=dump_script(script), model=script)
