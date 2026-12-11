"""Lesson script schema (the JSON contract shared by backend, editor and video engine).

The TypeScript mirror lives in ``studio/src/shared/types.ts``. Keep both in sync.

Coordinates are canvas pixels (default canvas 1920x1080), times are seconds.
Event ``start`` is relative to the start of its scene. Scenes play one after
another; scene ``duration`` is computed by :mod:`app.timing`.
"""
from __future__ import annotations

import re
from typing import Annotated, Literal, Union

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

SCHEMA_VERSION = 1

DEFAULT_PALETTE: dict[str, str] = {
    "white": "#FFFFFF",  # normal writing
    "yellow": "#FFD43B",  # important information
    "green": "#4ADE80",  # correct answers / positive results
    "blue": "#60A5FA",  # explanations and variables
    "red": "#F87171",  # errors, warnings, things to avoid
    "purple": "#C084FC",  # special concepts and definitions
    "orange": "#FB923C",
    "pink": "#F472B6",
    "cyan": "#22D3EE",
    "gray": "#9CA3AF",
}

_HEX = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")
_NAME = re.compile(r"^[a-zA-Z][a-zA-Z0-9_-]*$")


def _check_color(value: str) -> str:
    value = value.strip()
    if _HEX.match(value) or _NAME.match(value):
        return value.lower() if _NAME.match(value) else value
    raise ValueError(f"invalid colour {value!r}: use a hex code like #FFD43B or a palette name like 'yellow'")


Color = Annotated[str, Field(min_length=1, max_length=32)]


class Model(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True, validate_assignment=False)


class Point(Model):
    x: float = 0
    y: float = 0


class Size(Model):
    width: float = Field(100, gt=0, le=20000)
    height: float = Field(100, gt=0, le=20000)


class Box(Model):
    x: float = 0
    y: float = 0
    width: float = Field(100, gt=0)
    height: float = Field(100, gt=0)


class Narration(Model):
    """Spoken text attached to an event. Audio is generated per event (segment)."""

    text: str = ""
    audio: str | None = None  # project-relative path, e.g. "audio/event_1_ab12cd34.mp3"
    audioDuration: float | None = Field(None, ge=0)  # measured length of the audio file (s)
    offset: float = Field(0, ge=-30, le=60)  # seconds after the event start
    engine: str | None = None  # override: "edge" | "sapi"
    voice: str | None = None  # override voice id
    rate: int | None = Field(None, ge=-50, le=100)  # speed in percent (0 = normal)
    sourceHash: str | None = None  # hash of engine/voice/rate/text used to make `audio`
    imported: bool = False  # user-imported audio file (never regenerated automatically)


SyncMode = Literal["after", "with", "manual"]
Align = Literal["left", "center", "right"]

# ---------------------------------------------------------------------------
# Effects library: reusable animation presets applied to any element as a stack.
# Mirrored in studio/src/shared/effects.ts (EFFECT_PRESETS) - keep in sync.
# ---------------------------------------------------------------------------
EffectPhase = Literal["entrance", "emphasis", "motion", "exit"]

EFFECT_PRESETS: dict[str, EffectPhase] = {
    # entrance - how an element appears (runs together with the element's own drawing animation)
    "fadeIn": "entrance", "zoomIn": "entrance", "slideIn": "entrance", "popIn": "entrance",
    "bounceIn": "entrance", "rotateIn": "entrance", "flipIn": "entrance", "dropIn": "entrance",
    "elasticIn": "entrance", "blurReveal": "entrance", "maskReveal": "entrance", "wipeIn": "entrance",
    "stretchIn": "entrance", "splitReveal": "entrance", "glowReveal": "entrance", "glitchIn": "entrance",
    "typewriter": "entrance", "handwriting": "entrance", "strokeDraw": "entrance",
    # emphasis - draw attention to an element already on the board
    "glowPulse": "emphasis", "pulse": "emphasis", "bounce": "emphasis", "blink": "emphasis",
    "shake": "emphasis", "wiggle": "emphasis", "flash": "emphasis", "spotlight": "emphasis",
    "magnify": "emphasis", "colorChange": "emphasis", "neonGlow": "emphasis", "breathingGlow": "emphasis",
    "scaleEmphasis": "emphasis", "focusBlur": "emphasis", "lightSweep": "emphasis", "ripple": "emphasis",
    "floating": "emphasis", "jello": "emphasis", "circleEmphasis": "emphasis", "underlineEmphasis": "emphasis",
    "neonOutline": "emphasis", "chromaticAberration": "emphasis", "energyTrace": "emphasis",
    # motion - move elements around the board
    "move": "motion", "followPath": "motion", "orbit": "motion", "circularMotion": "motion",
    "pendulum": "motion", "wave": "motion", "spring": "motion", "randomShake": "motion",
    "followElement": "motion", "magnetic": "motion", "rotate3d": "motion", "perspectiveTilt": "motion",
    "flip3d": "motion", "motionTrail": "motion",
    # exit - how an element leaves the board
    "fadeOut": "exit", "zoomOut": "exit", "slideOut": "exit", "shrink": "exit", "rotateOut": "exit",
    "flipOut": "exit", "blurOut": "exit", "dissolve": "exit", "wipeOut": "exit", "glitchOut": "exit",
    "scatter": "exit", "explode": "exit", "chalkErase": "exit", "swipeErase": "exit",
    "burnAway": "exit", "disintegrate": "exit",
}

Easing = Literal["linear", "ease", "easeIn", "easeOut", "easeInOut", "back", "bounce", "elastic", "spring"]
Direction = Literal["left", "right", "up", "down", "in", "out", "clockwise", "counterclockwise"]
Trigger = Literal["start", "afterDraw", "narration", "time", "exit"]


class Effect(Model):
    """One entry of an element's effect stack. Several effects may run at the same time.

    Timing: the effect starts at its trigger time + ``delay``:
      start      = element start (default for entrance)
      afterDraw  = element start + element duration (default for emphasis/motion)
      narration  = when the element's narration starts
      time       = scene time ``at``
      exit       = when the element is removed (exitAt / erase / transition / end of scene) - default for exit
    One cycle lasts ``duration``; it is played ``repeat`` more times (-1 = keep repeating until
    the element exits) with ``repeatDelay`` between cycles.
    """

    id: str | None = None
    type: str
    phase: EffectPhase | None = None  # derived from the preset when omitted
    trigger: Trigger | None = None  # default depends on phase
    at: float | None = Field(None, ge=0)
    delay: float = Field(0, ge=0, le=600)
    duration: float = Field(0.6, gt=0, le=600)
    easing: Easing = "easeOut"
    intensity: float = Field(1, ge=0, le=10)  # 1 = preset default strength
    direction: Direction | None = None
    distance: float | None = Field(None, ge=0)  # px, for slide/move/drop/orbit radius...
    repeat: int = Field(0, ge=-1, le=1000)
    repeatDelay: float = Field(0, ge=0, le=600)
    fromValue: float | None = None  # generic start value (e.g. scale, opacity, angle)
    toValue: float | None = None
    color: Color | None = None  # glow / colorChange / spotlight colour
    to: Point | None = None  # move destination (canvas coords)
    path: list[Point] | None = None  # followPath points (canvas coords)
    target: str | None = None  # followElement / magnetic / orbit centre element id
    enabled: bool = True

    @field_validator("type")
    @classmethod
    def _known(cls, v: str) -> str:
        if v not in EFFECT_PRESETS:
            import difflib

            close = difflib.get_close_matches(v, EFFECT_PRESETS.keys(), n=1)
            hint = f" - did you mean {close[0]!r}?" if close else ""
            raise ValueError(f"unknown effect {v!r}{hint}")
        return v

    @field_validator("color")
    @classmethod
    def _color(cls, v):
        return None if v is None else _check_color(v)

    @model_validator(mode="after")
    def _defaults(self):
        if self.phase is None:
            self.phase = EFFECT_PRESETS[self.type]
        if self.trigger is None:
            self.trigger = {"entrance": "start", "exit": "exit"}.get(self.phase, "afterDraw")
        if self.trigger == "time" and self.at is None:
            raise ValueError("effect with trigger 'time' needs 'at' (scene time in seconds)")
        return self


class EventBase(Model):
    id: str = Field(min_length=1, max_length=80)
    label: str | None = None
    start: float = Field(0, ge=0)  # seconds from scene start (computed unless sync == "manual")
    duration: float = Field(1.0, ge=0, le=600)  # length of the visual animation
    sync: SyncMode = "after"
    dependsOn: list[str] = Field(default_factory=list)
    gap: float = Field(0.25, ge=0, le=60)  # delay added before this event when auto-timed
    layer: int = 0
    position: Point = Field(default_factory=lambda: Point(x=160, y=160))
    color: Color = "white"
    opacity: float = Field(1, ge=0, le=1)
    rotation: float = 0
    scale: float = Field(1, gt=0, le=20)
    narration: Narration | None = None
    fitToNarration: bool = False  # stretch the visual duration to the narration length
    exitAt: float | None = Field(None, ge=0)  # scene time at which the object disappears
    effects: list[Effect] = Field(default_factory=list)  # effect stack (see Effect / EFFECT_PRESETS)
    origin: Literal["script", "user"] = "script"
    edited: bool = False  # set when a user changes the event by hand (protected on re-import)
    locked: bool = False

    @field_validator("narration", mode="before")
    @classmethod
    def _narration_from_string(cls, v):
        if isinstance(v, str):
            return {"text": v} if v.strip() else None
        return v

    @field_validator("color")
    @classmethod
    def _color(cls, v: str) -> str:
        return _check_color(v)

    @field_validator("dependsOn", mode="before")
    @classmethod
    def _deps(cls, v):
        if v is None:
            return []
        if isinstance(v, str):
            return [v]
        return v


class Segment(Model):
    text: str
    color: Color | None = None

    @field_validator("color")
    @classmethod
    def _color(cls, v):
        return None if v is None else _check_color(v)


class WriteEvent(EventBase):
    """Handwritten text written stroke by stroke (plain text, e.g. ``2x + 4 = 6``)."""

    type: Literal["write"]
    content: str = ""
    segments: list[Segment] | None = None  # coloured parts; their concatenation is `content`
    font: str | None = None  # None -> script.defaults.font
    fontSize: float = Field(72, ge=6, le=600)
    strokeWidth: float = Field(1.5, ge=0, le=20)
    align: Align = "left"
    lineHeight: float = Field(1.3, ge=0.5, le=4)

    @model_validator(mode="after")
    def _content_from_segments(self):
        if self.segments:
            self.content = "".join(s.text for s in self.segments)
        if not self.content:
            raise ValueError("write event needs 'content' or 'segments'")
        return self


class TextEvent(EventBase):
    """Typeset text (titles, labels) with a simple animation."""

    type: Literal["text"]
    content: str
    font: str | None = None
    fontSize: float = Field(48, ge=6, le=600)
    align: Align = "left"
    bold: bool = False
    maxWidth: float | None = Field(None, gt=0)
    animation: Literal["fade", "typewriter", "handwriting", "wipe", "none"] = "fade"


class EquationPart(Model):
    latex: str
    color: Color | None = None

    @field_validator("color")
    @classmethod
    def _color(cls, v):
        return None if v is None else _check_color(v)


class EquationEvent(EventBase):
    """LaTeX maths rendered with KaTeX and revealed progressively (part by part)."""

    type: Literal["equation"]
    latex: str = ""
    parts: list[EquationPart] | None = None  # coloured pieces written one after another
    fontSize: float = Field(64, ge=6, le=600)
    align: Align = "left"
    animation: Literal["write", "fade", "none"] = "write"

    @model_validator(mode="after")
    def _latex_from_parts(self):
        if self.parts:
            self.latex = " ".join(p.latex for p in self.parts)
        if not self.latex.strip():
            raise ValueError("equation event needs 'latex' or 'parts'")
        return self


class TargetsMixin(Model):
    targets: list[str] = Field(min_length=1)

    @field_validator("targets", mode="before")
    @classmethod
    def _targets(cls, v):
        return [v] if isinstance(v, str) else v


class EraseEvent(EventBase, TargetsMixin):
    type: Literal["erase"]
    duration: float = Field(0.6, ge=0, le=600)
    style: Literal["wipe", "fade"] = "wipe"


# A target reference is an event id, optionally with a segment/part index: "event_1#2"
class HighlightEvent(EventBase):
    type: Literal["highlight"]
    target: str | None = None
    box: Box | None = None
    padding: float = 12
    alpha: float = Field(0.3, ge=0, le=1)
    color: Color = "yellow"
    duration: float = Field(0.6, ge=0, le=600)


class UnderlineEvent(EventBase):
    type: Literal["underline"]
    target: str | None = None
    width: float = Field(300, gt=0)  # used when there is no target (starts at `position`)
    strokeWidth: float = Field(5, gt=0, le=60)
    style: Literal["straight", "wavy", "double"] = "straight"
    color: Color = "yellow"
    duration: float = Field(0.6, ge=0, le=600)


class CircleEvent(EventBase):
    type: Literal["circle"]
    target: str | None = None
    radius: float | None = Field(None, gt=0)  # circle around `position` when no target
    rx: float | None = Field(None, gt=0)
    ry: float | None = Field(None, gt=0)
    padding: float = 18
    strokeWidth: float = Field(5, gt=0, le=60)
    color: Color = "yellow"
    duration: float = Field(0.8, ge=0, le=600)


class ArrowEvent(EventBase):
    type: Literal["arrow"]
    from_: Point = Field(alias="from")
    to: Point
    curve: float = 0  # bend amount in px (positive bends left of the direction of travel)
    strokeWidth: float = Field(5, gt=0, le=60)
    headSize: float = Field(22, ge=0, le=200)
    doubleHead: bool = False
    dashed: bool = False
    label: str | None = None
    labelColor: Color | None = None
    duration: float = Field(0.7, ge=0, le=600)


class LineEvent(EventBase):
    type: Literal["line"]
    from_: Point = Field(alias="from")
    to: Point
    strokeWidth: float = Field(4, gt=0, le=60)
    dashed: bool = False
    duration: float = Field(0.6, ge=0, le=600)


class RectangleEvent(EventBase):
    type: Literal["rectangle"]
    size: Size = Field(default_factory=lambda: Size(width=300, height=160))
    strokeWidth: float = Field(4, ge=0, le=60)
    fill: Color | None = None
    cornerRadius: float = Field(8, ge=0)
    duration: float = Field(0.8, ge=0, le=600)


class FreehandEvent(EventBase):
    type: Literal["freehand"]
    points: list[Point] = Field(min_length=2)  # absolute canvas coordinates
    strokeWidth: float = Field(5, gt=0, le=60)
    closed: bool = False
    duration: float = Field(1.0, ge=0, le=600)


class ImageEvent(EventBase):
    """Picture on the board. `position` is the top-left corner.

    `src` may be a project-relative path ("images/cell.png") or an http(s) URL. URLs are
    downloaded into the project's images/ folder on import/save ("localized") so renders
    work offline; the original URL is kept in `sourceUrl`.
    """

    type: Literal["image"]
    src: str
    sourceUrl: str | None = None
    credit: str | None = None  # attribution text (e.g. from Wikimedia Commons)
    size: Size | None = None
    fit: Literal["contain", "cover", "fill"] = "contain"
    animation: Literal["fade", "wipe", "none"] = "fade"
    duration: float = Field(0.8, ge=0, le=600)


class GraphFunction(Model):
    expr: str  # in x, e.g. "2*x + 4", "sin(x)", "x^2 - 3"
    color: Color = "yellow"
    label: str | None = None
    domain: tuple[float, float] | None = None
    strokeWidth: float = 4


class GraphPoint(Model):
    x: float
    y: float
    label: str | None = None
    color: Color = "white"


class GraphSeries(Model):
    """Polyline through data points (e.g. measured values, a triangle, a velocity-time graph)."""

    points: list[tuple[float, float]] = Field(min_length=2)
    color: Color = "blue"
    label: str | None = None
    dashed: bool = False
    showPoints: bool = True
    strokeWidth: float = 4


class GraphShade(Model):
    """Shaded area under `expr` (or between `expr` and `expr2`) from x=`from` to x=`to`."""

    expr: str
    expr2: str | None = None
    from_: float = Field(alias="from")
    to: float
    color: Color = "blue"
    alpha: float = Field(0.25, ge=0, le=1)


class GraphLine(Model):
    """Vertical (`x` set) or horizontal (`y` set) reference line, e.g. an asymptote."""

    x: float | None = None
    y: float | None = None
    color: Color = "gray"
    dashed: bool = True
    label: str | None = None


class GraphBar(Model):
    label: str
    value: float
    color: Color | None = None


class GraphEvent(EventBase):
    """Teaching graphs. `position` is the top-left corner of the plot area.

    kind="cartesian": axes + grid + functions/points/series/shading/reference lines (drawn progressively)
    kind="bar":       bar chart from `bars` (yRange used for the value axis)
    kind="numberline": a single horizontal axis over xRange with `points` marked on it
    """

    type: Literal["graph"]
    kind: Literal["cartesian", "bar", "numberline"] = "cartesian"
    title: str | None = None
    size: Size = Field(default_factory=lambda: Size(width=800, height=600))
    xRange: tuple[float, float] = (-10, 10)
    yRange: tuple[float, float] = (-10, 10)
    grid: bool = True
    gridStep: float | None = Field(None, gt=0)
    axisColor: Color = "white"
    xLabel: str | None = "x"
    yLabel: str | None = "y"
    showTicks: bool = True
    functions: list[GraphFunction] = Field(default_factory=list)
    points: list[GraphPoint] = Field(default_factory=list)
    series: list[GraphSeries] = Field(default_factory=list)
    shade: list[GraphShade] = Field(default_factory=list)
    lines: list[GraphLine] = Field(default_factory=list)
    bars: list[GraphBar] = Field(default_factory=list)
    duration: float = Field(2.0, ge=0, le=600)

    @model_validator(mode="after")
    def _ranges(self):
        if self.xRange[0] >= self.xRange[1] or self.yRange[0] >= self.yRange[1]:
            raise ValueError("graph ranges must be [min, max] with min < max")
        return self


class DiagramNode(Model):
    id: str
    label: str = ""
    x: float = 0  # relative to the event position
    y: float = 0
    shape: Literal["box", "circle", "ellipse", "none", "atom"] = "box"
    color: Color | None = None
    width: float | None = None
    height: float | None = None
    fontSize: float | None = None


class DiagramEdge(Model):
    from_: str = Field(alias="from")
    to: str
    label: str | None = None
    # flowchart: arrow|line|dashed ; molecule bonds: single|double|triple|wedge|hash
    style: Literal["arrow", "line", "dashed", "single", "double", "triple", "wedge", "hash"] = "arrow"
    color: Color | None = None


class DiagramEvent(EventBase):
    """Flowcharts, molecules (atoms + bonds), and generic node/edge drawings."""

    type: Literal["diagram"]
    kind: Literal["flowchart", "molecule", "generic"] = "generic"
    nodes: list[DiagramNode] = Field(min_length=1)
    edges: list[DiagramEdge] = Field(default_factory=list)
    fontSize: float = Field(40, ge=6, le=300)
    strokeWidth: float = Field(4, gt=0, le=40)
    duration: float = Field(2.0, ge=0, le=600)

    @model_validator(mode="after")
    def _edges_reference_nodes(self):
        ids = {n.id for n in self.nodes}
        for e in self.edges:
            for end in (e.from_, e.to):
                if end not in ids:
                    raise ValueError(f"diagram edge refers to unknown node {end!r}")
        return self


class NarrationEvent(EventBase):
    """Voice-over only: no visual."""

    type: Literal["narration"]


class PauseEvent(EventBase):
    type: Literal["pause"]


class TransitionEvent(EventBase):
    """Clears the board: everything shown earlier in this scene fades/wipes away."""

    type: Literal["transition"]
    style: Literal["clear", "fade"] = "clear"
    duration: float = Field(0.6, ge=0, le=600)


class MoveEvent(EventBase, TargetsMixin):
    type: Literal["move"]
    to: Point | None = None  # new position of the (first) target
    by: Point | None = None  # or a relative offset
    easing: Literal["linear", "ease", "spring"] = "ease"
    duration: float = Field(0.8, ge=0, le=600)


class ScaleEvent(EventBase, TargetsMixin):
    type: Literal["scale"]
    to: float = Field(1.2, gt=0, le=20)
    duration: float = Field(0.6, ge=0, le=600)


class FadeEvent(EventBase, TargetsMixin):
    type: Literal["fade"]
    to: float = Field(0.3, ge=0, le=1)
    duration: float = Field(0.6, ge=0, le=600)


class GroupEvent(EventBase):
    """Children are positioned relative to the group position and timed relative to its start."""

    type: Literal["group"]
    children: list["Event"] = Field(default_factory=list)


Event = Annotated[
    Union[
        WriteEvent,
        TextEvent,
        EquationEvent,
        EraseEvent,
        HighlightEvent,
        UnderlineEvent,
        CircleEvent,
        ArrowEvent,
        LineEvent,
        RectangleEvent,
        FreehandEvent,
        ImageEvent,
        GraphEvent,
        DiagramEvent,
        NarrationEvent,
        PauseEvent,
        TransitionEvent,
        MoveEvent,
        ScaleEvent,
        FadeEvent,
        GroupEvent,
    ],
    Field(discriminator="type"),
]
GroupEvent.model_rebuild()

EVENT_TYPES: tuple[str, ...] = (
    "write", "text", "equation", "erase", "highlight", "underline", "circle", "arrow", "line",
    "rectangle", "freehand", "image", "graph", "diagram", "narration", "pause", "transition",
    "move", "scale", "fade", "group",
)
# Events whose `targets` refer to other events.
TARGETING_TYPES = ("erase", "move", "scale", "fade")


class SceneTransition(Model):
    type: Literal["none", "fade", "wipe"] = "fade"
    duration: float = Field(0.5, ge=0, le=5)


class Scene(Model):
    id: str = Field(min_length=1, max_length=80)
    title: str = ""
    events: list[Event] = Field(default_factory=list)
    duration: float = Field(0, ge=0)  # computed by timing.retime_script
    minDuration: float | None = Field(None, ge=0)
    tail: float = Field(1.0, ge=0, le=30)  # hold time after the last event
    transition: SceneTransition = Field(default_factory=SceneTransition)
    background: Color | None = None
    notes: str | None = None
    origin: Literal["script", "user"] = "script"
    edited: bool = False


class AudioTrack(Model):
    id: str
    kind: Literal["music", "sfx"] = "music"
    src: str  # project-relative path or URL
    start: float = Field(0, ge=0)  # absolute seconds in the video
    duration: float | None = Field(None, gt=0)  # None = until end of file / video
    volume: float = Field(0.15, ge=0, le=1)
    loop: bool = False
    fadeIn: float = Field(0, ge=0)
    fadeOut: float = Field(0, ge=0)


class Canvas(Model):
    width: int = Field(1920, ge=64, le=7680)
    height: int = Field(1080, ge=64, le=7680)
    background: Color = "#000000"
    fps: int = Field(30, ge=1, le=120)


class Defaults(Model):
    font: str = "Ink Free"  # handwriting font (Windows ships Ink Free, Segoe Print, Segoe Script)
    textFont: str = "Segoe UI"
    fontSize: float = 72
    equationFontSize: float = 64
    writeSecondsPerChar: float = Field(0.09, gt=0, le=2)
    engine: str = "edge"  # TTS engine
    voice: str = "en-US-AndrewNeural"
    rate: int = Field(0, ge=-50, le=100)


class Promo(Model):
    """Bottom ribbon advertising an app (autopilot adds it for some courses).

    Shown for `show` seconds at `start`, then every `every` seconds, never while the
    Like & Subscribe card is on screen. `icon` is a data: URL or a project file path.
    """

    name: str = Field(min_length=1, max_length=60)
    subtitle: str = Field("", max_length=60)
    icon: str | None = None
    messages: list[str] = Field(default_factory=list, max_length=8)
    start: float = Field(20, ge=0)
    every: float = Field(150, ge=20)
    show: float = Field(12, ge=3, le=60)
    position: Literal["bottom", "top"] = "bottom"  # "top" for Shorts (YouTube's buttons cover the bottom)
    atEnd: bool = False  # show once, over the last `show` seconds (Shorts: after the teaching)


class Script(Model):
    version: int = SCHEMA_VERSION
    title: str = "Untitled lesson"
    description: str | None = None
    topic: str | None = None
    canvas: Canvas = Field(default_factory=Canvas)
    palette: dict[str, str] = Field(default_factory=lambda: dict(DEFAULT_PALETTE))
    defaults: Defaults = Field(default_factory=Defaults)
    scenes: list[Scene] = Field(min_length=1)
    audioTracks: list[AudioTrack] = Field(default_factory=list)
    promo: Promo | None = None
    duration: float = Field(0, ge=0)  # computed

    @field_validator("palette")
    @classmethod
    def _palette(cls, v: dict[str, str]) -> dict[str, str]:
        merged = dict(DEFAULT_PALETTE)
        for name, hexv in v.items():
            if not _HEX.match(hexv):
                raise ValueError(f"palette colour {name!r} must be a hex code, got {hexv!r}")
            merged[name.lower()] = hexv
        return merged

    @model_validator(mode="after")
    def _unique_ids(self):
        seen: set[str] = set()
        scene_ids: set[str] = set()
        for scene in self.scenes:
            if scene.id in scene_ids:
                raise ValueError(f"duplicate scene id {scene.id!r}")
            scene_ids.add(scene.id)
            for ev in iter_events(scene.events):
                if ev.id in seen:
                    raise ValueError(f"duplicate event id {ev.id!r} (event ids must be unique in the whole script)")
                seen.add(ev.id)
        return self


def iter_events(events: list) -> "list":
    """Flatten events including group children (depth first)."""
    out = []
    for ev in events:
        out.append(ev)
        if getattr(ev, "type", None) == "group":
            out.extend(iter_events(ev.children))
    return out


def json_schema() -> dict:
    return Script.model_json_schema(by_alias=True)
