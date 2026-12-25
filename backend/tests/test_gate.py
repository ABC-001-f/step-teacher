import importlib.util
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("gate", ROOT / "automation" / "gate.py")
gate = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gate)

SCHEDULE = {"seasons": [
    {"name": "JAMB", "months": [12, 1, 2, 3], "slots": [{"start": "11:07"}, {"start": "16:07"}]},
    {"name": "US", "months": [4, 5, 6, 7, 8, 9, 10, 11], "slots": [{"start": "16:07"}, {"start": "22:07"}]},
]}


def at(text):
    return datetime.fromisoformat(text).replace(tzinfo=timezone.utc)


def ok(when, url="https://youtu.be/x", **extra):
    return {"finishedAt": at(when).isoformat(), "youtubeUrl": url, **extra}


def test_current_slot_follows_the_season():
    s = gate.current_slot(SCHEDULE, at("2026-12-18T13:07"))
    assert (s["season"], s["slot"], s["key"]) == ("JAMB", 1, "2026-12-18T11:07Z")
    assert gate.current_slot(SCHEDULE, at("2026-12-18T20:07"))["slot"] == 2
    s = gate.current_slot(SCHEDULE, at("2027-05-02T02:07"))  # after midnight: yesterday's second slot
    assert (s["season"], s["slot"], s["key"]) == ("US", 2, "2027-05-01T22:07Z")
    s = gate.current_slot(SCHEDULE, at("2027-04-01T02:07"))  # first night of April: still March's slot
    assert (s["season"], s["slot"]) == ("JAMB", 2)
    assert gate.current_slot({}, at("2026-12-18T13:07")) is None


def test_manual_always_goes():
    go, _, slot = gate.decide("workflow_dispatch", [ok("2026-12-18T12:30")], at("2026-12-18T12:40"), SCHEDULE)
    assert go and slot["slot"] == 1


def test_backup_skips_when_slot_already_done():
    go, reason, _ = gate.decide("schedule", [ok("2026-12-18T12:30", slot="2026-12-18T11:07Z")],
                                at("2026-12-18T15:07"), SCHEDULE)
    assert not go and "already has a video" in reason


def test_old_entries_without_slot_count_for_the_slot_they_finished_in():
    hist = [ok("2026-12-18T12:30")]
    assert not gate.decide("schedule", hist, at("2026-12-18T13:07"), SCHEDULE)[0]
    assert gate.decide("schedule", hist, at("2026-12-18T16:07"), SCHEDULE)[0]  # next slot


def test_late_run_of_previous_slot_does_not_block_the_next():
    hist = [ok("2026-12-18T16:40", slot="2026-12-18T11:07Z")]  # slot 1 ran late, finished after 16:07
    assert gate.decide("schedule", hist, at("2026-12-18T18:07"), SCHEDULE)[0]


def test_backup_runs_when_main_failed():
    hist = [ok("2026-12-18T12:00", url=None, slot="2026-12-18T11:07Z")]
    assert gate.decide("schedule", hist, at("2026-12-18T13:07"), SCHEDULE)[0]


def test_quota_day_limit():
    hist = [ok("2026-12-18T09:00", slot="x"), ok("2026-12-18T12:00", slot="y")]
    go, reason, _ = gate.decide("schedule", hist, at("2026-12-18T16:07"), SCHEDULE)
    assert not go and "quota day" in reason
    hist = [ok("2026-12-18T07:00", slot="x"), ok("2026-12-18T12:00", slot="y")]  # 07:00 UTC: previous quota day
    assert gate.decide("schedule", hist, at("2026-12-18T16:07"), SCHEDULE)[0]


def test_gemini_failure_waits_for_the_next_day():
    bad = ok("2026-12-18T11:20", url=None, slot="2026-12-18T11:07Z", error="GeminiError: Gemini failed: HTTP 429")
    for when in ("2026-12-18T13:07", "2026-12-18T16:07", "2026-12-19T07:30"):
        go, reason, _ = gate.decide("schedule", [bad], at(when), SCHEDULE)
        assert not go and "Gemini" in reason
    assert gate.decide("schedule", [bad], at("2026-12-19T11:07"), SCHEDULE)[0]
    assert gate.decide("workflow_dispatch", [bad], at("2026-12-18T13:07"), SCHEDULE)[0]
    posted = {**bad, "youtubeUrl": "https://youtu.be/x"}  # the video was posted: the next slot goes ahead
    assert gate.decide("schedule", [posted], at("2026-12-18T16:07"), SCHEDULE)[0]


def test_bad_entries_are_ignored():
    assert gate.decide("schedule", [None, {"finishedAt": "bad", "youtubeUrl": "u"}, {}],
                       at("2026-12-18T13:07"), SCHEDULE)[0]


def test_config_schedule_matches_the_workflow_cron():
    cfg = json.loads((ROOT / "automation" / "config.json").read_text(encoding="utf-8"))
    wf = (ROOT / ".github" / "workflows" / "autopilot.yml").read_text(encoding="utf-8")
    months = sorted(m for s in cfg["schedule"]["seasons"] for m in s["months"])
    assert months == list(range(1, 13))
    for s in cfg["schedule"]["seasons"]:
        hours = ",".join(str(int(sl["start"].split(":")[0])) for sl in s["slots"])
        assert f'cron: "7 {hours} * ' in wf, (s["name"], hours)
        streams = {p.name for p in (ROOT / "automation" / "scheme").iterdir() if p.is_dir()}
        for sl in s["slots"]:
            assert set(sl["rotation"]) <= streams and len(set(sl["rotation"])) == len(sl["rotation"])


def test_gemini_outages_do_not_use_up_a_lessons_two_tries():
    from app import scheme
    base = ROOT / "automation" / "scheme"
    first = scheme.next_lesson(base, ["jamb-physics"], [], strict=True)

    def after(error):
        hist = [{"status": "failed", "topic": first.topic, "error": error}] * 2
        return scheme.next_lesson(base, ["jamb-physics"], hist, strict=True).topic

    assert after("GeminiError: Gemini failed after 8 attempt(s): m: HTTP 429 quota exceeded") == first.topic
    assert after("GeminiError: m: answer is not valid JSON (x)") != first.topic
    assert after("RuntimeError: narration failed") != first.topic
