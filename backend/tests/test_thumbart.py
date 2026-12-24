from app import gemini, thumbart


def test_sanitize_keeps_drawing_and_strips_unsafe_parts():
    raw = ('Here you go:\n<svg viewBox="0 0 400 400"><script>alert(1)</script>'
           '<rect width="10" height="10" onclick="x()" fill="url(http://evil/x)"/>'
           '<circle r="5" fill="url(#ta-g)"/><image href="http://evil/a.png"/><foreignObject/></svg> done')
    out = thumbart.sanitize_svg(raw)
    assert out and "<rect" in out and 'fill="url(#ta-g)"' in out
    for bad in ("script", "onclick", "evil", "image", "foreignObject"):
        assert bad not in out


def test_sanitize_rejects_non_svg_and_entities():
    assert thumbart.sanitize_svg("no svg here") is None
    outside = thumbart.sanitize_svg('<!DOCTYPE x [<!ENTITY a "b">]><svg><rect/></svg>')
    assert outside is None or "ENTITY" not in outside  # only the <svg> element is ever kept
    assert thumbart.sanitize_svg('<svg><!ENTITY a "b"><rect/></svg>') is None
    assert thumbart.sanitize_svg("<svg><g></g></svg>") is None  # nothing drawn


def test_example_is_valid():
    assert thumbart.sanitize_svg(thumbart.EXAMPLE.read_text(encoding="utf-8"))


def test_make_art_retries_then_returns_svg(monkeypatch):
    answers = iter(["sorry, no", '<svg viewBox="0 0 400 400"><circle r="9"/></svg>'])
    prompts = []

    def fake(prompt, **kw):
        prompts.append(prompt)
        return next(answers), "m"

    monkeypatch.setattr(gemini, "generate", fake)
    out = thumbart.make_art({"title": "Reading vernier calipers", "topic": "vernier"}, log=lambda m: None)
    assert out and "<circle" in out
    assert "Reading vernier calipers" in prompts[0] and "ta-steel" in prompts[0]  # example included


def test_make_art_failure_returns_none(monkeypatch):
    def boom(prompt, **kw):
        raise RuntimeError("quota")

    monkeypatch.setattr(gemini, "generate", boom)
    assert thumbart.make_art({"title": "x"}, log=lambda m: None) is None
