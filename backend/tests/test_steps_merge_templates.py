import pytest

from app import prompts
from app.merge import merge_append, merge_replace, merge_scene
from app.normalize import validate
from app.steps_parser import parse_steps, steps_to_script
from app.templates import TEMPLATES, get_template, list_templates

STEPS = """# Solving
[yellow] 2x + 4 = 6 || Here is our equation.
$2x = 6 - 4$ || Subtract four from both sides.
eq: [green] x = 1 || So x equals one.
text: Remember || A typeset note.
|| Just talking.
---
# Next scene
write: hello
"""


def test_steps_parser_basic():
    r = steps_to_script(STEPS, "My lesson")
    assert r.ok, r.errors
    s = r.script
    assert s["title"] == "My lesson"
    assert [sc["title"] for sc in s["scenes"]] == ["Solving", "Next scene"]
    evs = s["scenes"][0]["events"]
    types = [e["type"] for e in evs]
    # the "---" just before "# Next scene" is dropped: the new scene starts on a clean board anyway
    assert types == ["write", "equation", "equation", "text", "narration"]
    assert evs[0]["color"] == "yellow" and evs[0]["content"] == "2x + 4 = 6"
    assert evs[1]["latex"] == "2x = 6 - 4"
    assert evs[2]["color"] == "green" and evs[2]["latex"] == "x = 1"
    assert evs[0]["position"]["y"] == 140 and evs[1]["position"]["y"] > 140
    assert evs[0]["narration"]["text"] == "Here is our equation."
    assert s["scenes"][1]["events"][0]["position"]["y"] == 140


def test_steps_parser_wraps_to_new_board():
    text = "\n".join(f"line {i}" for i in range(20))
    data = parse_steps(text)
    evs = data["scenes"][0]["events"]
    assert any(e["type"] == "transition" for e in evs)
    assert all(e["position"]["y"] + 72 <= 1000 for e in evs if e["type"] == "write")


def test_steps_empty():
    assert not steps_to_script("  ").ok


def base_script():
    return validate({"title": "Old", "scenes": [
        {"id": "s1", "events": [
            {"id": "a", "type": "write", "content": "old a"},
            {"id": "b", "type": "write", "content": "old b edited", "edited": True},
            {"id": "u", "type": "write", "content": "user note", "origin": "user"},
        ]},
        {"id": "s2", "events": [{"id": "c", "type": "write", "content": "old c"}]},
    ]}).script


def test_merge_replace_preserves_edited_and_user_events():
    old = base_script()
    new = validate({"title": "New", "scenes": [
        {"id": "s1", "events": [
            {"id": "a", "type": "write", "content": "new a"},
            {"id": "b", "type": "write", "content": "new b"},
        ]},
    ]}).script
    merged, warnings = merge_replace(old, new)
    r = validate(merged)
    assert r.ok, r.errors
    evs = {e["id"]: e for e in r.script["scenes"][0]["events"]}
    assert evs["a"]["content"] == "new a"
    assert evs["b"]["content"] == "old b edited"  # protected
    assert evs["u"]["content"] == "user note"  # appended to same scene
    assert len(r.script["scenes"]) == 1  # s2 not user scene -> dropped
    assert r.script["title"] == "New"
    assert warnings


def test_merge_replace_appends_to_last_scene_when_scene_missing():
    old = base_script()
    new = validate({"scenes": [{"id": "other", "events": [{"id": "z", "type": "write", "content": "z"}]}]}).script
    merged, _ = merge_replace(old, new)
    ids = [e["id"] for e in merged["scenes"][-1]["events"]]
    assert "b" in ids and "u" in ids


def test_merge_append_renames_clashes_and_refs():
    old = base_script()
    new = validate({"scenes": [{"id": "s1", "events": [
        {"id": "a", "type": "write", "content": "x"},
        {"id": "h", "type": "highlight", "target": "a"},
    ]}]}).script
    merged, warnings = merge_append(old, new)
    r = validate(merged)
    assert r.ok, r.errors
    assert [s["id"] for s in r.script["scenes"]] == ["s1", "s2", "s1_2"]
    last = r.script["scenes"][-1]["events"]
    assert last[0]["id"] == "a_2" and last[1]["target"] == "a_2"


def test_merge_scene_keeps_protected():
    old = base_script()
    merged, _ = merge_scene(old, {"id": "s1", "title": "Better", "events": [
        {"id": "n1", "type": "write", "content": "fresh"},
        {"id": "c", "type": "write", "content": "clash with s2"},
    ]}, "s1")
    r = validate(merged)
    assert r.ok, r.errors
    s1 = r.script["scenes"][0]
    ids = [e["id"] for e in s1["events"]]
    assert s1["title"] == "Better"
    assert "n1" in ids and "b" in ids and "u" in ids and "a" not in ids
    assert "c_2" in ids  # renamed: 'c' lives in s2
    assert r.script["scenes"][1]["events"][0]["content"] == "old c"


@pytest.mark.parametrize("tid", list(TEMPLATES))
def test_templates_validate(tid):
    s = get_template(tid)
    assert s["scenes"]
    if tid != "blank":
        r = validate(s)
        assert r.ok and not [w for w in r.warnings if "unknown" in w], r.warnings
        narrated = [e for sc in s["scenes"] for e in sc["events"] if e.get("narration")]
        total = [e for sc in s["scenes"] for e in sc["events"]]
        assert len(narrated) >= len(total) * 0.6
        assert len(s["scenes"]) >= 3


def test_template_listing():
    ids = [t["id"] for t in list_templates()]
    assert "blank" in ids and len(ids) == 6


def test_prompt_worked_example_is_valid_and_prompt_complete():
    r = validate(prompts.WORKED_EXAMPLE)
    assert r.ok, r.errors
    p = prompts.lesson_prompt("photosynthesis", "beginner", 5, "use a diagram", "16:9")
    for needle in ("never skip", "WHY", "purple", "transition", "numberline", "molecule", "upload.wikimedia.org",
                   "ONLY the JSON", "#1", "1920x1080", "two x plus four", "sqrt"):
        assert needle.lower() in p.lower(), needle
    assert "photosynthesis" in p


def test_scene_fix_youtube_prompts():
    script = get_template("linear-equation")
    p = prompts.scene_prompt(script, "divide", "make it slower")
    assert "divide" in p and "make it slower" in p and "s2_eq" in p
    with pytest.raises(KeyError):
        prompts.scene_prompt(script, "nope", "x")
    f = prompts.fix_prompt('{"a":1}', [{"path": "scenes", "message": "missing"}])
    assert "scenes: missing" in f
    y = prompts.youtube_prompt(script)
    assert "Solving 2x + 4 = 6" in y


def test_steps_with_colour_tags_and_latex_are_not_json():
    from app.steps_parser import looks_like_json, looks_like_steps

    steps = "# Solve\n[yellow] 3x - 5 = 10 || We want x.\n$x = \\frac{15}{3}$ || Divide by three.\n---"
    assert looks_like_steps(steps) and not looks_like_json(steps)
    assert looks_like_json('{"title": "t", "scenes": []}')
    assert looks_like_json('```json\n[{"id": "s1"}]\n```')
    assert not looks_like_steps('Here is the script: {"title": "t"}')


def test_import_endpoint_accepts_steps_with_colour_tags(client):
    pid = client.post("/api/projects", json={"name": "s", "templateId": "blank"}).json()["meta"]["id"]
    text = "# Solve\n[yellow] 3x - 5 = 10 || We want x.\n$x = \\frac{15}{3}$ || Divide by three.\n[green] x = 5 || Done."
    r = client.post(f"/api/projects/{pid}/import", json={"text": text, "mode": "replace"}).json()
    assert r["report"]["ok"], r["report"]["errors"]
    evs = r["script"]["scenes"][0]["events"]
    assert [e["type"] for e in evs] == ["write", "equation", "write"]
    assert evs[0]["color"] == "yellow" and evs[2]["color"] == "green"


def test_steps_trailing_clear_before_new_scene_is_dropped():
    from app.steps_parser import parse_steps

    d = parse_steps("# A\nx = 5 || So x equals five.\n---\n# B\ncheck || Let's check.\n---")
    assert [e["type"] for e in d["scenes"][0]["events"]] == ["write"]
    assert [e["type"] for e in d["scenes"][1]["events"]] == ["write"]
    d = parse_steps("# A\nx = 5 || hi\n--- || Now let's clear the board.\n# B\ny || ok")
    assert d["scenes"][0]["events"][-1]["type"] == "transition"  # narrated clears are kept
