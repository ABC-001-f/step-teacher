"""Gemini client retry behaviour, font aliases and autopilot topic selection (no network)."""
import json

import httpx
import pytest

from app import autopilot, gemini


def _ok(text: str) -> httpx.Response:
    return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": text}]}, "finishReason": "STOP"}]})


def _client(responses: list, seen: list):
    def handler(request: httpx.Request):
        seen.append((request.url.path, request.headers.get("x-goog-api-key")))
        r = responses.pop(0)
        if isinstance(r, Exception):
            raise r
        return r

    return httpx.Client(transport=httpx.MockTransport(handler))


def test_retries_transient_errors_then_succeeds():
    seen, sleeps = [], []
    responses = [
        httpx.Response(503, json={"error": {"message": "overloaded"}}),
        httpx.ConnectError("boom"),
        httpx.Response(200, json={"candidates": []}),  # empty answer -> retried
        _ok('{"a": 1}'),
    ]
    text, model = gemini.generate("hi", api_key="k", models=["m1"], client=_client(responses, seen),
                                  sleep=sleeps.append, log=lambda _m: None)
    assert text == '{"a": 1}' and model == "m1"
    assert len(seen) == 4 and len(sleeps) == 3
    assert all(key == "k" for _, key in seen)


def test_honours_server_retry_delay():
    sleeps = []
    responses = [httpx.Response(429, json={"error": {"message": "quota", "details": [{"retryDelay": "17s"}]}}), _ok("x")]
    gemini.generate("hi", api_key="k", models=["m1"], client=_client(responses, []), sleep=sleeps.append, log=lambda _m: None)
    assert 17 <= sleeps[0] <= 19


def test_missing_model_falls_back_to_next():
    seen = []
    responses = [httpx.Response(404, json={"error": {"message": "not found"}}), _ok("x")]
    _, model = gemini.generate("hi", api_key="k", models=["gone", "m2"], client=_client(responses, seen),
                               sleep=lambda _s: None, log=lambda _m: None)
    assert model == "m2" and "gone" in seen[0][0] and "m2" in seen[1][0]


def test_bad_key_fails_fast():
    responses = [httpx.Response(400, json={"error": {"message": "API key not valid"}})]
    with pytest.raises(gemini.GeminiError, match="API key not valid"):
        gemini.generate("hi", api_key="k", models=["m1"], client=_client(responses, []), sleep=lambda _s: None)


def test_gives_up_after_attempts():
    responses = [httpx.Response(500, json={})] * 3
    with pytest.raises(gemini.GeminiError, match="after 3 attempt"):
        gemini.generate("hi", api_key="k", models=["m1"], attempts=3, client=_client(list(responses), []),
                        sleep=lambda _s: None, log=lambda _m: None)


def test_generate_json_strips_fences():
    responses = [_ok('```json\n{"topic": "Fractions"}\n```')]
    data, _ = gemini.generate_json("hi", api_key="k", models=["m1"], client=_client(responses, []))
    assert data == {"topic": "Fractions"}


def test_font_alias(monkeypatch, tmp_path):
    from app import config, fonts

    monkeypatch.setattr(fonts, "get_fonts", lambda refresh=False: {
        "kalam": {"name": "Kalam", "file": "Kalam-Regular.ttf", "path": str(tmp_path / "Kalam-Regular.ttf"),
                  "handwriting": True, "files": [str(tmp_path / "Kalam-Regular.ttf")]},
    })
    monkeypatch.setattr(config, "settings", config.Settings(font_aliases="Ink Free=Kalam; Bad ;x="))
    assert fonts.font_aliases() == {"ink free": "Kalam"}
    assert fonts.resolve_font("Ink Free").name == "Kalam-Regular.ttf"
    assert fonts.resolve_font("Segoe Print") is None


def test_pick_topic_uses_queue_and_skips_done(monkeypatch, tmp_path):
    (tmp_path / "topics.txt").write_text("# comment\nA\nB\nC\n", encoding="utf-8")
    monkeypatch.setattr(autopilot, "AUTOMATION", tmp_path)
    history = [
        {"topic": "A", "status": "success"},
        {"topic": "B", "status": "failed"},
        {"topic": "B", "status": "failed"},
    ]
    assert autopilot.pick_topic(autopilot.load_config(), history) == ("C", "topics.txt", None)


def test_pick_topic_asks_gemini_when_queue_empty(monkeypatch, tmp_path):
    monkeypatch.setattr(autopilot, "AUTOMATION", tmp_path)
    prompts = []

    def fake(prompt, **_kw):
        prompts.append(prompt)
        return {"topic": "Vectors"}, "m"

    monkeypatch.setattr(gemini, "generate_json", fake)
    assert autopilot.pick_topic(autopilot.load_config(), [{"topic": "Old one", "status": "success"}]) == ("Vectors", "gemini", None)
    assert "Old one" in prompts[0]


def test_load_config_merges_defaults(monkeypatch, tmp_path):
    (tmp_path / "config.json").write_text(json.dumps({"_help": "x", "level": "college", "render": {"fps": 60}}))
    monkeypatch.setattr(autopilot, "AUTOMATION", tmp_path)
    cfg = autopilot.load_config()
    assert cfg["level"] == "college" and cfg["render"]["fps"] == 60 and cfg["render"]["width"] == 1920
    assert "_help" not in cfg


def test_rotates_model_after_repeated_overload():
    seen = []
    responses = [httpx.Response(503, json={})] * 2 + [_ok("x")]
    _, model = gemini.generate("hi", api_key="k", models=["busy", "m2"], client=_client(list(responses), seen),
                               sleep=lambda _s: None, log=lambda _m: None)
    assert model == "m2" and ["busy" in p for p, _ in seen] == [True, True, False]


def test_missing_key_fails_without_touching_history(monkeypatch, tmp_path):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setattr(autopilot, "AUTOMATION", tmp_path)
    monkeypatch.setattr(autopilot, "OUT", tmp_path / "out")
    s = autopilot.run()
    assert s["status"] == "failed" and "GEMINI_API_KEY" in s["error"]
    assert not (tmp_path / "history.json").exists()


# --------------------------------------------------------------------------- scheme of work
def _course(root, stream, name, title, lessons):
    d = root / "scheme" / stream
    d.mkdir(parents=True, exist_ok=True)
    head = (f"# title: {title}\n# level: lvl {title}\n# equivalents: eq\n# exams: ex\n"
            f"# playlist: PL {title}\n#\n# --- unit ---\n")
    (d / name).write_text(head + "\n".join(lessons) + "\n", encoding="utf-8")


def test_scheme_rotates_streams_and_keeps_course_order(monkeypatch, tmp_path):
    from app import scheme

    _course(tmp_path, "junior", "01-a.txt", "J1", ["j1", "j2"])
    _course(tmp_path, "junior", "02-b.txt", "J2", ["j3"])
    _course(tmp_path, "senior", "01-a.txt", "S1", ["s1", "s2"])
    root = tmp_path / "scheme"
    history: list[dict] = []
    got = []
    for _ in range(5):
        lesson = scheme.next_lesson(root, ["senior", "junior"], history)
        got.append(lesson.topic)
        history.append({"topic": lesson.topic, "status": "success", "stream": lesson.course.stream})
    assert got == ["s1", "j1", "s2", "j2", "j3"]  # senior exhausted -> junior continues
    assert scheme.next_lesson(root, ["senior", "junior"], history) is None
    c = scheme.load(root)["junior"][0]
    assert (c.title, c.level, c.playlist, c.lessons) == ("J1", "lvl J1", "PL J1", ["j1", "j2"])


def test_scheme_skips_lessons_that_failed_twice(tmp_path):
    from app import scheme

    _course(tmp_path, "junior", "01-a.txt", "J1", ["j1", "j2"])
    hist = [{"topic": "j1", "status": "failed"}]
    assert scheme.next_lesson(tmp_path / "scheme", [], hist).topic == "j1"  # one failure: try again
    hist.append({"topic": "J1 ", "status": "failed"})  # case and spacing do not matter
    assert scheme.next_lesson(tmp_path / "scheme", [], hist).topic == "j2"


def test_scheme_skips_paused_streams(tmp_path):
    from app import scheme

    _course(tmp_path, "junior", "01-a.txt", "J1", ["j1"])
    _course(tmp_path, "senior", "01-a.txt", "S1", ["s1"])
    root = tmp_path / "scheme"
    assert scheme.next_lesson(root, ["junior"], [], paused=["junior"]).topic == "s1"
    assert scheme.next_lesson(root, [], [{"topic": "s1", "status": "success"}], paused=["junior"]) is None


def test_pick_topic_uses_scheme_after_queue(monkeypatch, tmp_path):
    _course(tmp_path, "junior", "01-a.txt", "J1", ["j1"])
    monkeypatch.setattr(autopilot, "AUTOMATION", tmp_path)
    topic, source, lesson = autopilot.pick_topic(autopilot.load_config(), [])
    assert (topic, source, lesson.course.title, lesson.index) == ("j1", "scheme", "J1", 0)


def test_snapshot_times_before_clears_and_at_scene_ends():
    from app import review

    data = {"scenes": [
        {"id": "s1", "duration": 10, "tail": 1.0,
         "events": [{"id": "a", "type": "write", "start": 0}, {"id": "t", "type": "transition", "start": 5}]},
        {"id": "s2", "duration": 6, "tail": 1.0, "events": [{"id": "b", "type": "write", "start": 0}]},
    ]}
    shots = review.snapshot_times(data)
    assert [(s["scene"], round(s["t"], 2)) for s in shots] == [("s1", 4.85), ("s1", 9.3), ("s2", 15.3)]
    assert len(review.snapshot_times(data, max_frames=2)) == 2


def test_fix_scenes_rewrites_only_major_scenes(monkeypatch):
    from app import review

    script = {"title": "T", "scenes": [{"id": "s1", "events": [{"id": "a", "type": "pause"}]},
                                       {"id": "s2", "events": [{"id": "b", "type": "pause"}]}]}
    asked = []

    def fake(prompt, **_kw):
        asked.append(prompt)
        return {"id": "wrong", "title": "new", "events": [{"id": "a2", "type": "pause"}]}, "m"

    monkeypatch.setattr(gemini, "generate_json", fake)
    probs = [{"scene": "s1", "severity": "major", "issue": "overlap", "fix": "move"},
             {"scene": "s2", "severity": "minor", "issue": "meh", "fix": ""}]
    new, fixed = review.fix_scenes(script, probs, log=lambda m: None)
    assert fixed == ["s1"] and len(asked) == 1 and "overlap" in asked[0]
    assert new["scenes"][0] == {"id": "s1", "title": "new", "events": [{"id": "a2", "type": "pause"}]}
    assert new["scenes"][1] == script["scenes"][1]


# --------------------------------------------------------------------------- Shorts
def _shorts_cfg(**shorts):
    cfg = json.loads(json.dumps(autopilot.DEFAULT_CONFIG))
    cfg["shorts"].update({"enabled": True, "count": 2, "frameCheck": False, **shorts})
    cfg["youtube"] = {"privacy": "public", "playlistId": "PLmain", "descriptionFooter": "main footer"}
    return cfg


def _fake_short_pipeline(monkeypatch, tmp_path, *, fail_on: int | None = None, duration: float = 48.0):
    from app import storage

    monkeypatch.setattr(autopilot, "OUT", tmp_path / "out")
    calls = {"uploads": [], "scripts": 0}
    main_script = {"title": "Main lesson", "topic": "t",
                   "scenes": [{"id": "s1", "title": "A", "events": [{"id": "e", "narration": "hello"}]}]}

    def fake_gemini_script(prompt, cfg, what):
        calls["scripts"] += 1
        if fail_on == calls["scripts"]:
            raise RuntimeError("Gemini down")
        assert "PORTRAIT SHORT LAYOUT" in prompt and "Main lesson" in prompt
        return {"title": f"Short title {calls['scripts']}", "description": "Quick trick.", "scenes": []}, "m", []

    def fake_render(pid, kind, cfg, w, h):
        assert (w, h) == (1080, 1920)
        p = tmp_path / f"{pid}.mp4"
        p.write_bytes(b"mp4")
        return p

    def fake_upload(video, thumb, meta, cfg, summary, settings=None):
        assert thumb is None and settings["playlistId"] == "" and settings["descriptionFooter"] == "short footer"
        calls["uploads"].append(meta)
        return f"https://youtu.be/short{len(calls['uploads'])}"

    made = []
    monkeypatch.setattr(autopilot, "gemini_script", fake_gemini_script)
    monkeypatch.setattr(autopilot, "create_project", lambda script: (made.append(script) or f"p{len(made)}", []))
    monkeypatch.setattr(autopilot, "narrate", lambda pid, cfg: {})
    monkeypatch.setattr(autopilot, "render", fake_render)
    monkeypatch.setattr(autopilot, "upload_to_youtube", fake_upload)
    monkeypatch.setattr(storage, "load_script",
                        lambda pid: (main_script if pid == "main" else {"duration": duration}, None))
    return calls, made


def test_shorts_link_to_main_video_and_take_no_storage(monkeypatch, tmp_path):
    calls, made = _fake_short_pipeline(monkeypatch, tmp_path)
    summary = {"warnings": []}
    res = autopilot.make_shorts("main", "https://youtu.be/MAIN", {"title": "Main lesson", "tags": ["a", "b"]},
                                None, _shorts_cfg(descriptionFooter="short footer"), summary)
    assert [r["status"] for r in res] == ["success", "success"]
    assert [r["youtubeUrl"] for r in res] == ["https://youtube.com/shorts/short1", "https://youtube.com/shorts/short2"]
    for meta in calls["uploads"]:
        assert meta["description"].splitlines()[0] == "▶ Full lesson, every step explained: https://youtu.be/MAIN"
        assert "#shorts" in meta["description"] and "shorts" in meta["tags"]
    for script in made:  # portrait canvas and the "full lesson" ribbon at the top
        assert script["canvas"]["width"] == 1080 and script["canvas"]["height"] == 1920
        assert script["promo"]["position"] == "top" and script["promo"]["atEnd"] and "Main lesson" in script["promo"]["messages"][0]
    assert not list((tmp_path / "out" / "shorts").glob("*.mp4"))  # uploaded files are deleted


def test_failed_short_does_not_stop_the_other(monkeypatch, tmp_path):
    calls, _ = _fake_short_pipeline(monkeypatch, tmp_path, fail_on=1)
    res = autopilot.make_shorts("main", "https://youtu.be/MAIN", {"title": "Main lesson", "tags": []},
                                None, _shorts_cfg(descriptionFooter="short footer"), {"warnings": []})
    assert res[0]["status"] == "failed" and "Gemini down" in res[0]["error"]
    assert res[1]["status"] == "success" and len(calls["uploads"]) == 1


def test_too_long_short_is_not_uploaded(monkeypatch, tmp_path):
    calls, _ = _fake_short_pipeline(monkeypatch, tmp_path, duration=200)
    res = autopilot.make_shorts("main", "https://youtu.be/MAIN", {"title": "Main lesson", "tags": []},
                                None, _shorts_cfg(count=1, descriptionFooter="short footer"), {"warnings": []})
    assert res[0]["status"] == "failed" and "limit" in res[0]["error"] and not calls["uploads"]


def test_no_shorts_without_main_video_url(monkeypatch, tmp_path):
    calls, _ = _fake_short_pipeline(monkeypatch, tmp_path)
    summary = {"warnings": []}
    assert autopilot.make_shorts("main", None, {"title": "x"}, None, _shorts_cfg(), summary) == []
    assert calls["scripts"] == 0 and summary["warnings"]


def test_shorts_layout_rules_follow_canvas():
    from app.prompts import layout_rules_for, scene_prompt

    assert "PORTRAIT SHORT LAYOUT" in layout_rules_for(1080, 1920)
    assert "BOARD LAYOUT (canvas 1920x1080" in layout_rules_for(1920, 1080)
    script = {"title": "S", "canvas": {"width": 1080, "height": 1920},
              "scenes": [{"id": "s1", "title": "", "events": []}]}
    assert "strokeWidth" in scene_prompt(script, "s1", "fix")


# --------------------------------------------------------------------------- maths typed as text
def _script_with(ev: dict) -> str:
    return json.dumps({"title": "T", "scenes": [{"id": "s1", "title": "", "events": [ev]}]})


def test_maths_as_text_flags_carets_but_not_equations():
    s = {"scenes": [{"events": [
        {"id": "h", "type": "text", "content": "8^(2/3) = ?"},
        {"id": "ok", "type": "equation", "latex": "x^{2}"},
        {"id": "plain", "type": "write", "content": "top = power"},
        {"id": "g", "type": "group", "children": [{"id": "w", "type": "write", "content": "sqrt(9) = 3"}]},
    ]}]}
    found = autopilot.maths_as_text(s)
    assert [f["path"] for f in found] == ["scenes[0].events[0]", "scenes[0].events[3].children[0]"]


def test_gemini_is_asked_to_turn_typed_maths_into_equations(monkeypatch):
    answers = [_script_with({"id": "a", "type": "write", "content": "x^2 = 4"}),
               _script_with({"id": "a", "type": "equation", "latex": "x^{2} = 4"})]
    prompts = []

    def fake_generate(prompt, **kw):
        prompts.append(prompt)
        return answers.pop(0), "m"

    monkeypatch.setattr(gemini, "generate", fake_generate)
    script, _, warnings = autopilot.gemini_script("p", {"scriptAttempts": 3}, "x")
    assert script["scenes"][0]["events"][0]["type"] == "equation" and not warnings
    assert "plain text" in prompts[1]


def test_typed_maths_alone_never_fails_the_run(monkeypatch):
    monkeypatch.setattr(gemini, "generate",
                        lambda prompt, **kw: (_script_with({"id": "a", "type": "write", "content": "x^2"}), "m"))
    script, _, warnings = autopilot.gemini_script("p", {"scriptAttempts": 2}, "x")
    assert script["scenes"][0]["events"][0]["type"] == "write" and "maths as plain text" in warnings[-1]


# --------------------------------------------------------------------------- scheduled Shorts
def test_publish_time_follows_the_delays():
    from datetime import datetime, timedelta, timezone

    now = datetime.now(timezone.utc)
    t0 = autopilot.publish_time(now, [3, 6], 0)
    t2 = autopilot.publish_time(now, [3, 6], 2)  # the last delay repeats
    assert t0 == (now + timedelta(hours=3)).strftime("%Y-%m-%dT%H:%M:%SZ")
    assert t2 == (now + timedelta(hours=6)).strftime("%Y-%m-%dT%H:%M:%SZ")
    assert autopilot.publish_time(now, [], 0) is None  # no delays: publish at once
    assert autopilot.publish_time(now - timedelta(hours=3), [3], 0) is None  # too late to schedule


def test_shorts_are_scheduled_after_the_main_video(monkeypatch, tmp_path):
    calls, _ = _fake_short_pipeline(monkeypatch, tmp_path)
    autopilot.make_shorts("main", "https://youtu.be/MAIN", {"title": "Main lesson", "tags": []}, None,
                          _shorts_cfg(descriptionFooter="short footer", publishDelayHours=[3, 6]), {"warnings": []})
    times = [m["publishAt"] for m in calls["uploads"]]
    assert len(times) == 2 and times[0] < times[1]


def test_shorts_count_their_delays_from_when_a_scheduled_main_video_goes_public(monkeypatch, tmp_path):
    calls, _ = _fake_short_pipeline(monkeypatch, tmp_path)
    autopilot.make_shorts("main", "https://youtu.be/MAIN", {"title": "Main lesson", "tags": []}, None,
                          _shorts_cfg(descriptionFooter="short footer", publishDelayHours=[2, 4]),
                          {"warnings": [], "youtubePublishAt": "2099-01-01T12:00:00Z"})
    assert [m["publishAt"] for m in calls["uploads"]] == ["2099-01-01T14:00:00Z", "2099-01-01T16:00:00Z"]


# --------------------------------------------------------------------------- test-run fixes
def _portrait(*events):
    return {"canvas": {"width": 1080, "height": 1920}, "scenes": [{"id": "s1", "events": list(events)}]}


def test_too_wide_flags_lines_that_run_off_a_phone_screen():
    ok = {"id": "ok", "type": "write", "content": "bottom = ROOT", "fontSize": 110, "position": {"x": 90, "y": 300}}
    long_eq = {"id": "q", "type": "equation", "latex": "\\text{Find E when } \\lambda = 500\\text{ nm}",
               "fontSize": 104, "position": {"x": 90, "y": 500}}
    long_txt = {"id": "t", "type": "text", "content": "Why does light carry energy?", "bold": True,
                "fontSize": 110, "position": {"x": 90, "y": 700}}
    found = autopilot.too_wide(_portrait(ok, long_eq, long_txt))
    assert [f["path"] for f in found] == ["scenes[0].events[1]", "scenes[0].events[2]"]
    # landscape lessons are not checked
    assert autopilot.too_wide({"scenes": [{"events": [long_eq]}]}) == []


def test_fraction_counts_as_its_wider_part():
    assert autopilot._latex_chars("\\frac{1}{2}") == 1
    assert autopilot._latex_chars("\\frac{100}{2}") == 3


def test_second_short_is_told_what_the_first_one_taught(monkeypatch, tmp_path):
    from app import prompts

    seen = []
    real = prompts.shorts_prompt
    monkeypatch.setattr(prompts, "shorts_prompt", lambda *a, **k: seen.append(a) or real(*a, **k))
    _fake_short_pipeline(monkeypatch, tmp_path)
    autopilot.make_shorts("main", "https://youtu.be/MAIN", {"title": "Main lesson", "tags": []}, None,
                          _shorts_cfg(descriptionFooter="short footer"), {"warnings": []})
    assert seen[0][-1] == [] and seen[1][-1] == ["Short title 1: Quick trick."]
    assert "DIFFERENT idea" in real({"title": "L", "scenes": []}, "a", "b", made=["Short title 1: Quick trick."])


def test_narration_retries_wait_longer_each_time(monkeypatch):
    from app import narration

    results = [{"generated": 0, "skipped": 0, "failed": [{"id": "e1", "error": "1006"}]}] * 3 + \
              [{"generated": 1, "skipped": 0, "failed": []}]
    calls, waits = iter(results), []
    monkeypatch.setattr(narration, "generate", lambda pid: next(calls))
    monkeypatch.setattr(autopilot.time, "sleep", waits.append)
    autopilot.narrate("p", {"narrationAttempts": 6, "narrationRetrySeconds": 30})
    assert waits == [30, 60, 90]


def test_scheme_strict_rotation_uses_other_streams_only_when_finished(tmp_path):
    from app import scheme

    _course(tmp_path, "a", "01-a.txt", "A", ["a1"])
    _course(tmp_path, "b", "01-a.txt", "B", ["b1"])
    _course(tmp_path, "c", "01-a.txt", "C", ["c1"])
    root = tmp_path / "scheme"
    hist = [{"topic": "a1", "status": "success", "stream": "a"}]
    assert scheme.next_lesson(root, ["a", "b"], hist, strict=True).topic == "b1"
    hist.append({"topic": "b1", "status": "success", "stream": "b"})
    assert scheme.next_lesson(root, ["a", "b"], hist, strict=True).topic == "c1"  # rotation finished
    # the place in the rotation comes from `recent` (one slot's runs), not from every run
    assert scheme.next_lesson(root, ["a", "b", "c"], [], strict=True,
                              recent=[{"stream": "a"}]).topic == "b1"


def test_slot_rotation_reads_the_season_and_slot(monkeypatch):
    cfg = {"schedule": {"seasons": [{"name": "JAMB", "months": [12], "slots": [
        {"start": "11:07", "rotation": ["jamb-english", "jamb"]}, {"start": "16:07", "rotation": ["computing"]}]}]}}
    monkeypatch.setenv("AUTOPILOT_SEASON", "JAMB")
    monkeypatch.setenv("AUTOPILOT_SLOT", "2")
    assert autopilot.slot_rotation(cfg) == ("JAMB", 2, ["computing"])
    monkeypatch.setenv("AUTOPILOT_SLOT", "")
    assert autopilot.slot_rotation(cfg)[2] is None
