"""Effects library: schema validation and lenient import."""
from app.normalize import validate
from app.prompts import lesson_prompt
from app.schema import EFFECT_PRESETS, Effect


def _script(effects):
    return {"title": "t", "scenes": [{"id": "s1", "events": [
        {"id": "e1", "type": "write", "content": "2x + 4 = 6", "effects": effects},
        {"id": "e2", "type": "circle", "target": "e1"},
    ]}]}


def test_effect_defaults_by_phase():
    assert Effect(type="fadeIn").trigger == "start"
    assert Effect(type="glowPulse").phase == "emphasis"
    assert Effect(type="glowPulse").trigger == "afterDraw"
    assert Effect(type="chalkErase").trigger == "exit"


def test_effect_stack_validates_and_dumps():
    r = validate(_script([{"type": "handwriting"}, {"type": "glowPulse", "color": "yellow", "repeat": -1},
                          {"type": "scaleEmphasis", "toValue": 1.1}]))
    assert r.ok, r.errors
    effects = r.script["scenes"][0]["events"][0]["effects"]
    assert [e["type"] for e in effects] == ["handwriting", "glowPulse", "scaleEmphasis"]
    assert effects[1]["repeat"] == -1 and effects[1]["phase"] == "emphasis"


def test_effect_shorthand_and_aliases():
    r = validate(_script(["fade in", "Glow-Pulse", {"name": "chalk", "repeat": "forever"}, "zoom_in"]))
    assert r.ok, r.errors
    types = [e["type"] for e in r.script["scenes"][0]["events"][0]["effects"]]
    assert types == ["fadeIn", "glowPulse", "chalkErase", "zoomIn"]
    assert any("interpreted as" in w for w in r.warnings)


def test_unknown_effect_is_readable_error():
    r = validate(_script([{"type": "glowPulsee"}]))
    assert not r.ok
    msg = " ".join(e["message"] for e in r.errors)
    assert "glowPulse" in msg


def test_time_trigger_requires_at():
    r = validate(_script([{"type": "fadeOut", "trigger": "time"}]))
    assert not r.ok


def test_prompt_mentions_every_effect():
    p = lesson_prompt("Solve 2x + 4 = 6")
    for name in EFFECT_PRESETS:
        assert name in p, name
