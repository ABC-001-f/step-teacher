import json

import pytest

from app.normalize import JsonExtractError, extract_json, normalize_raw, validate


def ev_list(report, scene=0):
    return report.script["scenes"][scene]["events"]


def test_extract_json_fences_prose_comments_trailing_commas():
    text = """Sure! Here is your lesson:
```json
{
  // the title
  "title": "T", /* block */
  "scenes": [{"id": "s1", "events": [{"type": "write", "content": "a // not a comment",},],},],
}
```
Hope this helps!"""
    data = extract_json(text)
    assert data["title"] == "T"
    assert data["scenes"][0]["events"][0]["content"] == "a // not a comment"


def test_extract_json_array_and_error_position():
    assert extract_json("prefix [1, 2,] suffix") == [1, 2]
    with pytest.raises(JsonExtractError) as exc:
        extract_json('Here:\n{\n  "a": 1\n  "b": 2\n}')
    assert exc.value.line == 4
    assert "line 4" in str(exc.value)


def test_extract_json_errors_for_empty_and_no_json():
    with pytest.raises(JsonExtractError):
        extract_json("   ")
    with pytest.raises(JsonExtractError):
        extract_json("no json here")


def test_string_narration_missing_ids_and_events_only():
    r = validate({"title": "X", "events": [
        {"type": "write", "content": "2x + 4 = 6", "narration": "Here is our equation."},
        {"type": "narration", "narration": "Then we talk."},
    ]})
    assert r.ok, r.errors
    evs = ev_list(r)
    assert evs[0]["narration"]["text"] == "Here is our equation."
    assert evs[0]["id"] and evs[1]["id"] and evs[0]["id"] != evs[1]["id"]
    assert r.script["scenes"][0]["id"] == "scene_1"
    # auto duration: chars * 0.09 clamped
    assert evs[0]["duration"] == pytest.approx(min(12, max(0.6, len("2x+4=6") * 0.09)))
    assert any("wrapped" in w for w in r.warnings)


def test_top_level_list_of_scenes_and_duplicate_ids():
    data = [
        {"id": "a", "events": [{"id": "e1", "type": "write", "content": "x"}]},
        {"id": "a", "events": [{"id": "e1", "type": "write", "content": "y"}]},
    ]
    r = validate(data)
    assert r.ok, r.errors
    assert [s["id"] for s in r.script["scenes"]] == ["a", "a_2"]
    assert ev_list(r, 1)[0]["id"] == "e1_2"
    assert any("duplicate" in w for w in r.warnings)


def test_generated_ids_do_not_clash_with_explicit_ids():
    r = validate({"scenes": [{"id": "s", "events": [
        {"type": "write", "content": "a"},
        {"id": "s_e1", "type": "write", "content": "b"},
    ]}]})
    assert r.ok, r.errors
    ids = [e["id"] for e in ev_list(r)]
    assert len(set(ids)) == 2 and "s_e1" in ids


def test_shapes_positions_from_to_equation_content_palette():
    r = validate({"palette": {"Brand": "#123456"}, "scenes": [{"events": [
        {"id": "w", "type": "write", "content": "hi", "position": [100, 200], "color": "Yellow"},
        {"id": "a", "type": "arrow", "from": [0, 0], "to": [100, 50]},
        {"id": "q", "type": "equation", "content": "$x^2$"},
    ]}]})
    assert r.ok, r.errors
    evs = ev_list(r)
    assert evs[0]["position"] == {"x": 100, "y": 200}
    assert evs[0]["color"] == "yellow"
    assert evs[1]["from"] == {"x": 0, "y": 0}  # by_alias: 'from', not 'from_'
    assert "from_" not in evs[1]
    assert evs[2]["latex"] == "x^2"
    assert r.script["palette"]["brand"] == "#123456"


def test_unknown_type_gives_suggestion():
    r = validate({"scenes": [{"events": [{"id": "h", "type": "hilight", "target": "x"}]}]})
    assert not r.ok
    err = r.errors[0]
    assert err["path"] == "scenes[0].events[0].type"
    assert "highlight" in err["message"]


def test_type_aliases_are_accepted_with_warning():
    r = validate({"scenes": [{"events": [{"id": "m", "type": "math", "latex": "x"}, {"id": "c", "type": "clear"}]}]})
    assert r.ok, r.errors
    assert [e["type"] for e in ev_list(r)] == ["equation", "transition"]
    assert any("interpreted" in w for w in r.warnings)


def test_readable_pydantic_paths():
    r = validate({"scenes": [{"events": [
        {"id": "a", "type": "write", "content": "x"},
        {"id": "b", "type": "write", "content": "y"},
        {"id": "c", "type": "write", "content": "z", "fontSize": 1},
    ]}]})
    assert not r.ok
    assert r.errors[0]["path"] == "scenes[0].events[2].fontSize"
    assert "'c'" in r.errors[0]["message"]


def test_unknown_keys_warn():
    r = validate({"scenes": [{"events": [{"id": "a", "type": "write", "content": "x", "sparkle": True}]}], "foo": 1})
    assert r.ok
    assert any("sparkle" in w for w in r.warnings)
    assert any("foo" in w for w in r.warnings)


def test_bad_references_are_errors():
    r = validate({"scenes": [{"events": [
        {"id": "eq", "type": "write", "segments": [{"text": "2x"}, {"text": " + 4"}]},
        {"id": "h", "type": "highlight", "target": "eq#5"},
        {"id": "e", "type": "erase", "targets": ["nope"]},
        {"id": "w", "type": "write", "content": "x", "dependsOn": ["eqq"]},
    ]}]})
    assert not r.ok
    paths = {e["path"] for e in r.errors}
    assert "scenes[0].events[1].target" in paths
    assert "scenes[0].events[2].targets[0]" in paths
    assert "scenes[0].events[3].dependsOn[0]" in paths
    assert any("Did you mean 'eq'" in e["message"] for e in r.errors)


def test_group_children_references_ok():
    r = validate({"scenes": [{"events": [
        {"id": "g", "type": "group", "children": [{"id": "child", "type": "write", "content": "c"}]},
        {"id": "c1", "type": "circle", "target": "child"},
    ]}]})
    assert r.ok, r.errors


def test_validate_from_text_with_json_error_reports_line():
    r = validate('{"scenes": [\n {"events": [ {"type": "write" "content": "x"} ]}\n]}')
    assert not r.ok
    assert r.errors[0]["path"].startswith("line 2")


def test_normalize_raw_does_not_mutate_input():
    data = {"events": [{"type": "write", "content": "x"}]}
    before = json.dumps(data)
    normalize_raw(data)
    assert json.dumps(data) == before


def test_validated_script_is_retimed():
    r = validate({"scenes": [{"events": [
        {"id": "a", "type": "write", "content": "abc", "duration": 1},
        {"id": "b", "type": "write", "content": "def", "duration": 1},
    ]}]})
    evs = ev_list(r)
    assert evs[1]["start"] > evs[0]["start"]
    assert r.script["duration"] > 0
