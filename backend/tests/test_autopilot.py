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
    assert autopilot.pick_topic(autopilot.load_config(), history) == ("C", "topics.txt")


def test_pick_topic_asks_gemini_when_queue_empty(monkeypatch, tmp_path):
    monkeypatch.setattr(autopilot, "AUTOMATION", tmp_path)
    prompts = []

    def fake(prompt, **_kw):
        prompts.append(prompt)
        return {"topic": "Vectors"}, "m"

    monkeypatch.setattr(gemini, "generate_json", fake)
    assert autopilot.pick_topic(autopilot.load_config(), [{"topic": "Old one", "status": "success"}]) == ("Vectors", "gemini")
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
