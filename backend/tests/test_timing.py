from app.schema import Script
from app.timing import estimate_speech_seconds, retime_script, scene_offsets


def make(events, tail=1.0):
    return Script.model_validate({"scenes": [{"id": "s", "tail": tail, "events": events}]})


def test_audio_longer_than_estimate_shifts_following_events():
    events = [
        {"id": "a", "type": "write", "content": "x", "duration": 1, "gap": 0, "narration": "one two three"},
        {"id": "b", "type": "write", "content": "y", "duration": 1, "gap": 0},
    ]
    s1 = retime_script(make(events))
    est_b = s1.scenes[0].events[1].start
    assert est_b == estimate_speech_seconds("one two three")

    events[0]["narration"] = {"text": "one two three", "audio": "audio/a.mp3", "audioDuration": 5.0}
    s2 = retime_script(make(events))
    assert s2.scenes[0].events[1].start == 5.0
    assert s2.scenes[0].duration == 5.0 + 1 + 1.0


def test_with_sync_starts_together():
    s = retime_script(make([
        {"id": "a", "type": "write", "content": "x", "duration": 2, "gap": 0.5},
        {"id": "b", "type": "circle", "radius": 10, "sync": "with", "gap": 0},
    ]))
    a, b = s.scenes[0].events
    assert a.start == 0.5 and b.start == 0.5


def test_after_depends_on_and_manual():
    s = retime_script(make([
        {"id": "a", "type": "write", "content": "x", "duration": 3, "gap": 0},
        {"id": "b", "type": "write", "content": "y", "duration": 1, "gap": 0, "sync": "with"},
        {"id": "c", "type": "write", "content": "z", "duration": 1, "gap": 0, "dependsOn": ["b"]},
        {"id": "m", "type": "write", "content": "m", "duration": 1, "sync": "manual", "start": 10},
    ]))
    a, b, c, m = s.scenes[0].events
    assert b.start == 0
    assert c.start == 1.0  # after b (not after a)
    assert m.start == 10
    assert s.scenes[0].duration == 12.0


def test_scene_offsets_and_total():
    s = Script.model_validate({"scenes": [
        {"id": "s1", "events": [{"id": "a", "type": "pause", "duration": 2, "gap": 0}]},
        {"id": "s2", "events": [{"id": "b", "type": "pause", "duration": 1, "gap": 0}]},
    ]})
    retime_script(s)
    assert scene_offsets(s) == {"s1": 0.0, "s2": 3.0}
    assert s.duration == 5.0
