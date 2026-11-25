import math
import struct
import wave
from pathlib import Path

import pytest

from app import db, storage
from app.audio import AudioError, measure_duration
from app.fonts import FontError, font_family, read_name_table
from app.schema import Script
from app.templates import get_template
from app.tts.pronounce import apply_pronunciations
from app.youtube import build_srt, chapters, fmt_chapter_time, narration_segments, split_cues, youtube_package


def write_wav(path: Path, seconds: float = 1.0, rate: int = 8000):
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        frames = b"".join(struct.pack("<h", int(3000 * math.sin(i / 10))) for i in range(int(rate * seconds)))
        w.writeframes(frames)
    return path


# ------------------------------------------------------------------ storage

def test_create_save_list_duplicate_delete():
    d = storage.create_project("My Lesson!", "linear-equation")
    pid = d["meta"]["id"]
    assert pid.startswith("my-lesson-")
    pdir = storage.project_dir(pid)
    for sub in ("audio", "images", "exports", "thumbnails", ".history"):
        assert (pdir / sub).is_dir()
    assert d["meta"]["sceneCount"] == 4 and d["meta"]["duration"] > 0
    assert [p["id"] for p in storage.list_projects()] == [pid]

    script = d["script"]
    script["title"] = "Changed"
    storage.save_script(pid, script, force_snapshot=True)
    got = storage.get_project(pid)
    assert got["script"]["title"] == "Changed" and got["recovered"] is False
    assert len(storage.list_history(pid)) == 2

    meta = storage.rename_project(pid, "Renamed")
    assert meta["name"] == "Renamed"

    dup = storage.duplicate_project(pid)
    assert dup["id"] != pid and dup["name"] == "Renamed (copy)"
    assert storage.get_project(dup["id"])["script"]["title"] == "Changed"

    storage.delete_project(pid)
    with pytest.raises(storage.ProjectNotFound):
        storage.project_dir(pid)
    trash = list((storage.projects_root() / ".trash").iterdir())
    assert len(trash) == 1
    assert [p["id"] for p in storage.list_projects()] == [dup["id"]]


def test_snapshot_throttle_and_limit():
    pid = storage.create_project("t")["meta"]["id"]
    s = storage.get_project(pid)["script"]
    storage.save_script(pid, s)  # throttled (snapshot taken at creation just now)
    assert len(storage.list_history(pid)) == 1
    for _ in range(storage.SNAPSHOT_KEEP + 5):
        storage.snapshot(pid, s, force=True)
    assert len(storage.list_history(pid)) == storage.SNAPSHOT_KEEP


def test_recover_from_corrupt_script():
    pid = storage.create_project("rec", "newtons-second-law")["meta"]["id"]
    pdir = storage.project_dir(pid)
    (pdir / "script.json").write_text("{ this is not json", encoding="utf-8")
    d = storage.get_project(pid)
    assert d["recovered"] is True
    assert d["script"]["title"].startswith("Newton")
    assert list(pdir.glob("script.corrupt-*.json"))
    # file was repaired
    assert storage.get_project(pid)["recovered"] is False


def test_recover_from_missing_script_without_history():
    pid = storage.create_project("rec2")["meta"]["id"]
    pdir = storage.project_dir(pid)
    for f in (pdir / ".history").iterdir():
        f.unlink()
    (pdir / "script.json").unlink()
    d = storage.get_project(pid)
    assert d["recovered"] is True and d["script"]["scenes"]


def test_project_id_traversal_rejected():
    with pytest.raises(storage.ProjectNotFound):
        storage.project_dir("../etc")


def test_restore_history():
    pid = storage.create_project("h", "linear-equation")["meta"]["id"]
    first = storage.list_history(pid)[0]["file"]
    s = storage.get_project(pid)["script"]
    s["title"] = "Other"
    storage.save_script(pid, s, force_snapshot=True)
    d = storage.restore_history(pid, first)
    assert d["script"]["title"] == "Solving 2x + 4 = 6"
    with pytest.raises(storage.StorageError):
        storage.restore_history(pid, "../../x.json")


# ------------------------------------------------------------------ db

def test_settings_roundtrip():
    s = db.get_settings()
    assert s["palette"]["yellow"] and s["defaults"]["voice"]
    s2 = db.update_settings({"pronunciations": {"CO2": "C O two"}, "defaults": {"rate": 10}})
    assert s2["pronunciations"] == {"CO2": "C O two"} and s2["defaults"]["rate"] == 10
    with pytest.raises(db.SettingsError):
        db.update_settings({"palette": {"x": "notahex"}})
    with pytest.raises(db.SettingsError):
        db.update_settings({"defaults": {"rate": 1000}})
    db.touch_recent("p1")
    db.touch_recent("p2")
    assert db.get_settings()["recentProjects"][:2] == ["p2", "p1"]


# ------------------------------------------------------------------ audio / tts helpers

def test_measure_wav(tmp_path):
    p = write_wav(tmp_path / "a.wav", 1.5)
    assert measure_duration(p) == pytest.approx(1.5, abs=0.01)
    bad = tmp_path / "b.mp3"
    bad.write_bytes(b"not audio at all" * 10)
    with pytest.raises(AudioError):
        measure_duration(bad)


def test_pronunciations_whole_word_case_insensitive():
    m = {"CO2": "C O two", "x": "ex", "C++": "C plus plus"}
    assert apply_pronunciations("co2 and CO2s, x2 x", m) == "C O two and CO2s, x2 ex"
    assert apply_pronunciations("I like C++.", m) == "I like C plus plus."


# ------------------------------------------------------------------ youtube

def test_srt_and_chapters():
    s = Script.model_validate(get_template("linear-equation"))
    segs = narration_segments(s)
    assert segs and segs[0]["start"] >= 0
    srt = build_srt(s)
    assert srt.startswith("1\n00:00:")
    blocks = srt.strip().split("\n\n")
    for b in blocks:
        lines = b.split("\n")
        assert " --> " in lines[1]
        assert len(lines) <= 4  # index, time, max 2 text lines
        assert all(len(t) <= 84 for t in lines[2:])
    ch = chapters(s)
    assert ch[0]["time"] == "0:00" and ch[1]["title"] == "Step 1: Undo the + 4"
    pkg = youtube_package(s)
    assert "0:00 The problem" in pkg["description"]
    assert pkg["tags"] and pkg["titles"][0] == "Solving 2x + 4 = 6"


def test_split_cues_long_sentence():
    text = "word " * 60 + ". Short one."
    cues = split_cues(text)
    assert all(len(c) <= 84 for c in cues)
    assert " ".join(cues).split() == text.split()
    assert fmt_chapter_time(3725) == "1:02:05"


def test_srt_uses_measured_audio_duration():
    s = Script.model_validate({"scenes": [{"id": "s", "events": [
        {"id": "a", "type": "narration", "gap": 0, "narration": {"text": "Hello there.", "audio": "audio/a.mp3", "audioDuration": 7.5}},
    ]}]})
    from app.timing import retime_script

    retime_script(s)
    assert narration_segments(s)[0]["end"] == pytest.approx(7.5)


# ------------------------------------------------------------------ fonts

INKFREE = Path("C:/Windows/Fonts/Inkfree.ttf")


@pytest.mark.skipif(not INKFREE.exists(), reason="Ink Free not installed")
def test_font_name_table_inkfree():
    names = read_name_table(INKFREE)
    assert names[1] == "Ink Free"
    assert font_family(INKFREE) == ("Ink Free", "Regular")


def test_font_reader_rejects_non_fonts(tmp_path):
    p = tmp_path / "x.ttf"
    p.write_bytes(b"hello world, definitely not a font")
    with pytest.raises(FontError):
        read_name_table(p)


def test_font_reader_synthetic(tmp_path):
    # minimal sfnt with only a 'name' table holding a Windows en-US family name
    fam = "Test Hand".encode("utf-16-be")
    records = struct.pack(">HHHHHH", 3, 1, 0x409, 1, len(fam), 0)
    name_table = struct.pack(">HHH", 0, 1, 6 + 12) + records + fam
    header = b"\x00\x01\x00\x00" + struct.pack(">HHHH", 1, 16, 0, 0)
    offset = 12 + 16
    table_dir = b"name" + struct.pack(">III", 0, offset, len(name_table))
    p = tmp_path / "t.ttf"
    p.write_bytes(header + table_dir + name_table)
    assert read_name_table(p)[1] == "Test Hand"
