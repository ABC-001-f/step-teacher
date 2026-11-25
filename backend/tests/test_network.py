"""Tests needing the internet (Edge TTS, Wikimedia). Skipped automatically when offline."""
import pytest

from app import images, narration, storage
from app.audio import measure_duration
from app.tts import ENGINES

from .conftest import online

pytestmark = pytest.mark.network

needs_edge = pytest.mark.skipif(not online("speech.platform.bing.com"), reason="offline (Edge TTS)")
needs_commons = pytest.mark.skipif(not online("commons.wikimedia.org"), reason="offline (Wikimedia)")


@needs_edge
def test_edge_synthesis(tmp_path):
    p = ENGINES["edge"].synthesize("Two x plus four equals six.", tmp_path / "t", "en-US-AndrewNeural", 10)
    assert p.suffix == ".mp3" and 0.8 < measure_duration(p) < 10


@needs_edge
def test_generate_narration_for_project():
    pid = storage.create_project("n", "linear-equation")["meta"]["id"]
    res = narration.generate(pid, ["lin_eq", "lin_goal"])
    assert res["generated"] == 2, res
    evs = {e["id"]: e for e in res["script"]["scenes"][0]["events"]}
    n = evs["lin_eq"]["narration"]
    assert n["audio"].startswith("audio/lin_eq_") and n["audioDuration"] > 0 and n["sourceHash"]
    # second run skips (hash unchanged)
    res2 = narration.generate(pid, ["lin_eq", "lin_goal"])
    assert res2["generated"] == 0 and res2["skipped"] == 2
    # timing uses measured duration
    assert evs["lin_goal"]["start"] >= evs["lin_eq"]["start"] + n["audioDuration"]


@needs_commons
def test_wikimedia_search():
    res = images.search_wikimedia("water molecule", 5)
    assert res and res[0]["url"].startswith("https://") and res[0]["thumbUrl"]
