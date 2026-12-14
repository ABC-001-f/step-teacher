import importlib.util
from datetime import datetime, timedelta, timezone
from pathlib import Path

_spec = importlib.util.spec_from_file_location("gate", Path(__file__).resolve().parents[2] / "automation" / "gate.py")
gate = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gate)

NOW = datetime(2026, 12, 12, 20, 7, tzinfo=timezone.utc)  # 12:07 Pacific; quota day began 08:00 UTC


def ok(hours_ago, url="https://youtu.be/x"):
    return {"finishedAt": (NOW - timedelta(hours=hours_ago)).isoformat(), "youtubeUrl": url}


def test_manual_always_goes():
    assert gate.decide("workflow_dispatch", [ok(0.5), ok(1)], NOW)[0]


def test_backup_skips_when_slot_already_done():
    go, reason = gate.decide("schedule", [ok(1.5)], NOW)
    assert not go and "slot is done" in reason


def test_next_slot_runs_after_previous_slot():
    assert gate.decide("schedule", [ok(5.4)], NOW)[0]  # 10:07 slot finished at 10:45, now the 16:07 slot


def test_backup_runs_when_main_was_dropped_or_failed():
    assert gate.decide("schedule", [ok(14)], NOW)[0]  # last video was the previous slot
    assert gate.decide("schedule", [ok(14), ok(1, url=None)], NOW)[0]  # failed before upload


def test_quota_day_limit():
    go, reason = gate.decide("schedule", [ok(11), ok(7)], NOW)
    assert not go and "quota day" in reason
    assert gate.decide("schedule", [ok(13), ok(7)], NOW)[0]  # 13 h ago is the previous quota day


def test_bad_entries_are_ignored():
    assert gate.decide("schedule", [None, {"finishedAt": "bad", "youtubeUrl": "u"}, {}], NOW)[0]
