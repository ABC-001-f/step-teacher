"""Narration-aware auto-timing.

Mirrored in ``studio/src/shared/timing.ts`` - keep both identical.

Rules (per scene, events processed in order):

* ``sync == "manual"``: keep ``start`` as stored.
* ``sync == "with"``: start together with ``dependsOn[0]`` (or the previous
  event when there is none), plus ``gap``.
* ``sync == "after"`` (default): start after ``dependsOn`` have finished (all
  of them), or after *everything so far* has finished when there are no
  dependencies, plus ``gap`` (the very first event gets ``gap`` too).

An event's *step end* is ``max(visual end, narration end)``. The narration
length is the measured audio duration when audio exists, otherwise an
estimate (words / 2.6 + 0.3 s). So when the real audio turns out longer than
estimated, every following event shifts automatically.

``fitToNarration`` (and narration/pause events) stretch ``duration`` to the
narration length. Group children are timed relative to the group start
(their own ``start`` values) and the group duration covers all children.

Scene duration = max(step ends) + tail, at least ``minDuration``.
"""
from __future__ import annotations

from .schema import Script, Scene

WORDS_PER_SECOND = 2.6
NARRATION_PAD = 0.3


def estimate_speech_seconds(text: str, rate: int = 0) -> float:
    words = len(text.split())
    if words == 0:
        return 0.0
    speed = max(0.25, 1 + rate / 100)
    return round(words / (WORDS_PER_SECOND * speed) + NARRATION_PAD, 3)


def narration_length(ev, default_rate: int = 0) -> float:
    n = getattr(ev, "narration", None)
    if not n or not n.text.strip():
        return 0.0
    if n.audio and n.audioDuration:
        return float(n.audioDuration)
    return estimate_speech_seconds(n.text, n.rate if n.rate is not None else default_rate)


def _group_duration(ev, default_rate: int) -> float:
    end = 0.0
    for child in ev.children:
        if child.type == "group":
            child.duration = _group_duration(child, default_rate)
        nl = narration_length(child, default_rate)
        if child.fitToNarration or child.type in ("narration", "pause"):
            child.duration = max(child.duration, nl + (child.narration.offset if child.narration else 0))
        n_end = child.start + (child.narration.offset if child.narration else 0) + nl
        end = max(end, child.start + child.duration, n_end)
    return round(end, 3)


def retime_scene(scene: Scene, default_rate: int = 0) -> Scene:
    starts: dict[str, float] = {}
    step_end: dict[str, float] = {}
    cursor = 0.0  # time when everything so far has finished
    prev_id: str | None = None

    for ev in scene.events:
        if ev.type == "group":
            ev.duration = _group_duration(ev, default_rate)

        nl = narration_length(ev, default_rate)
        offset = ev.narration.offset if ev.narration else 0.0
        if ev.fitToNarration or ev.type in ("narration", "pause"):
            ev.duration = round(max(ev.duration, nl + max(offset, 0)), 3)

        if ev.sync == "manual":
            start = ev.start
        elif ev.sync == "with":
            ref = ev.dependsOn[0] if ev.dependsOn else prev_id
            start = (starts.get(ref, 0.0) if ref else 0.0) + ev.gap
        else:
            deps = [d for d in ev.dependsOn if d in step_end]
            base = max(step_end[d] for d in deps) if deps else cursor
            start = base + ev.gap

        start = round(max(0.0, start), 3)
        ev.start = start
        starts[ev.id] = start
        end = max(start + ev.duration, start + offset + nl)
        step_end[ev.id] = end
        cursor = max(cursor, end)
        prev_id = ev.id

    duration = cursor + scene.tail
    if scene.minDuration:
        duration = max(duration, scene.minDuration)
    scene.duration = round(max(duration, 0.5), 3)
    return scene


def retime_script(script: Script) -> Script:
    rate = script.defaults.rate
    total = 0.0
    for scene in script.scenes:
        retime_scene(scene, rate)
        total += scene.duration
    script.duration = round(total, 3)
    return script


def scene_offsets(script: Script) -> dict[str, float]:
    """Absolute start time (s) of every scene."""
    out: dict[str, float] = {}
    t = 0.0
    for scene in script.scenes:
        out[scene.id] = round(t, 3)
        t += scene.duration
    return out
