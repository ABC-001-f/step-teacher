"""Decide whether a scheduled autopilot run should make a video, and which slot it is for.

The day has two slots whose times and topics depend on the season (automation/config.json ->
"schedule"). GitHub starts scheduled runs late and sometimes not at all, so the workflow has a
main trigger for each slot plus backup triggers a few hours later. This gate makes sure that only
one of them actually makes a video, and that the YouTube upload quota is respected:

* the run belongs to the slot that started most recently (today's or, after midnight, yesterday's);
* skip if a video of this slot already reached YouTube (this is a backup, or a very late main run);
* skip if ``MAX_PER_QUOTA_DAY`` videos already reached YouTube in the current YouTube quota day
  (which resets at midnight Pacific time);
* skip if a run failed because of Gemini (its free daily limit, or an outage) in the same Pacific day:
  Gemini's daily limit resets at midnight Pacific too, so the autopilot continues the next day.

Manual runs always go ahead and count for the slot they run in. A run that failed for
another reason before its video reached YouTube does not count, so a backup trigger retries it.
The record of what reached YouTube is automation/history.json, written by every run.

Usage: python3 automation/gate.py
  prints the reason and writes go=true/false, season, slot (1, 2, ...) and slot_key to $GITHUB_OUTPUT
"""
from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

MAX_PER_QUOTA_DAY = 2  # 1 video + 2 Shorts each: 6 uploads a quota day
QUOTA_TZ = ZoneInfo("America/Los_Angeles")
HERE = Path(__file__).resolve().parent
HISTORY = HERE / "history.json"
CONFIG = HERE / "config.json"


def _parse(ts: str | None) -> datetime | None:
    try:
        dt = datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def season_for(schedule: dict, month: int) -> dict | None:
    for s in (schedule or {}).get("seasons") or []:
        if month in (s.get("months") or []):
            return s
    return None


def current_slot(schedule: dict, now: datetime) -> dict | None:
    """The slot that started most recently: {"season", "slot" (1-based), "start", "key"}.
    None when the config has no seasons (one rotation for every run)."""
    best = None
    for days_back in (0, 1):
        day = (now - timedelta(days=days_back)).date()
        season = season_for(schedule, day.month)
        for i, slot in enumerate((season or {}).get("slots") or []):
            h, m = (int(x) for x in str(slot["start"]).split(":"))
            start = datetime(day.year, day.month, day.day, h, m, tzinfo=timezone.utc)
            if start <= now and (best is None or start > best["start"]):
                best = {"season": season.get("name", ""), "slot": i + 1, "start": start,
                        "key": start.strftime("%Y-%m-%dT%H:%MZ")}
    return best


def uploads(history: list) -> list[dict]:
    """Runs whose main video reached YouTube, with their finish time parsed."""
    out = []
    for e in history:
        if isinstance(e, dict) and e.get("youtubeUrl"):
            t = _parse(e.get("finishedAt"))
            if t:
                out.append({**e, "_t": t})
    return out


def gemini_failed(entry, since: datetime) -> bool:
    """A run that made no video because of Gemini and finished at or after ``since``."""
    if not isinstance(entry, dict) or entry.get("youtubeUrl"):
        return False
    t = _parse(entry.get("finishedAt"))
    return bool(t and t >= since and str(entry.get("error") or "").startswith("GeminiError"))


def decide(event: str, history: list, now: datetime, schedule: dict | None = None) -> tuple[bool, str, dict | None]:
    slot = current_slot(schedule or {}, now)
    if event != "schedule":
        return True, f"{event} run: always goes ahead.", slot
    done = uploads(history)
    if slot:
        # entries from before slots were recorded count for the slot they finished in
        mine = [e for e in done if e.get("slot") == slot["key"] or (not e.get("slot") and e["_t"] >= slot["start"])]
        if mine:
            return False, (f"Skipped: slot {slot['slot']} ({slot['season']}, started {slot['key']}) already has a "
                           f"video, posted at {max(e['_t'] for e in mine):%Y-%m-%d %H:%M} UTC."), slot
    day_start = now.astimezone(QUOTA_TZ).replace(hour=0, minute=0, second=0, microsecond=0)
    today = [e for e in done if e["_t"] >= day_start]
    if len(today) >= MAX_PER_QUOTA_DAY:
        return False, (f"Skipped: {len(today)} videos already reached YouTube this YouTube quota day "
                       f"(since {day_start.astimezone(timezone.utc):%Y-%m-%d %H:%M} UTC)."), slot
    if any(gemini_failed(e, day_start) for e in history):
        return False, ("Skipped: Gemini failed earlier today (daily limit or outage); continuing after "
                       f"{day_start + timedelta(days=1):%Y-%m-%d} 00:00 Pacific time."), slot
    where = f" slot {slot['slot']} ({slot['season']}, started {slot['key']})" if slot else " this slot"
    return True, f"Go: no video reached YouTube in{where} yet.", slot


def _load(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def main() -> int:
    history = _load(HISTORY, [])
    history = history if isinstance(history, list) else []
    cfg = _load(CONFIG, {})
    go, reason, slot = decide(os.environ.get("EVENT", ""), history, datetime.now(timezone.utc),
                              (cfg if isinstance(cfg, dict) else {}).get("schedule"))
    print(reason)
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as fh:
            fh.write(f"go={'true' if go else 'false'}\n")
            fh.write(f"season={slot['season'] if slot else ''}\n")
            fh.write(f"slot={slot['slot'] if slot else ''}\n")
            fh.write(f"slot_key={slot['key'] if slot else ''}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
