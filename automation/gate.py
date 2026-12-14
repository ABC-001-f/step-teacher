"""Decide whether a scheduled autopilot run should make a video.

GitHub starts scheduled runs late and sometimes not at all, so the workflow has a main
trigger for each slot plus backup triggers a few hours later. This gate makes sure that
only one of them actually makes a video, and that the YouTube upload quota is respected:

* skip if a video reached YouTube in the last ``RECENT_HOURS`` hours (the slot is already done:
  this is a backup, or a very late main run);
* skip if ``MAX_PER_QUOTA_DAY`` videos already reached YouTube in the current YouTube quota day
  (which resets at midnight Pacific time).

Manual runs always go ahead (they still count for later scheduled runs). A run that failed
before its video reached YouTube does not count, so a backup trigger retries it.
The record of what reached YouTube is automation/history.json, written by every run.

Usage: python3 automation/gate.py   (prints the reason, writes go=true/false to $GITHUB_OUTPUT)
"""
from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

RECENT_HOURS = 4  # slots are 6 h apart: shorter than that, longer than a slot's backups (4 h)
MAX_PER_QUOTA_DAY = 2  # 1 video + 2 Shorts each: 6 uploads a quota day
QUOTA_TZ = ZoneInfo("America/Los_Angeles")
HISTORY = Path(__file__).resolve().parent / "history.json"


def _parse(ts: str | None) -> datetime | None:
    try:
        dt = datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def uploads(history: list) -> list[datetime]:
    """Finish times of runs whose main video reached YouTube."""
    out = []
    for e in history:
        if isinstance(e, dict) and e.get("youtubeUrl"):
            t = _parse(e.get("finishedAt"))
            if t:
                out.append(t)
    return out


def decide(event: str, history: list, now: datetime) -> tuple[bool, str]:
    if event != "schedule":
        return True, f"{event} run: always goes ahead."
    done = uploads(history)
    recent = [t for t in done if now - timedelta(hours=RECENT_HOURS) <= t <= now]
    if recent:
        return False, (f"Skipped: a video already reached YouTube at {max(recent):%Y-%m-%d %H:%M} UTC "
                       f"(within {RECENT_HOURS} h), so this slot is done.")
    day_start = now.astimezone(QUOTA_TZ).replace(hour=0, minute=0, second=0, microsecond=0)
    today = [t for t in done if t >= day_start]
    if len(today) >= MAX_PER_QUOTA_DAY:
        return False, (f"Skipped: {len(today)} videos already reached YouTube this YouTube quota day "
                       f"(since {day_start.astimezone(timezone.utc):%Y-%m-%d %H:%M} UTC).")
    return True, "Go: no video reached YouTube in this slot yet."


def main() -> int:
    try:
        history = json.loads(HISTORY.read_text(encoding="utf-8"))
        history = history if isinstance(history, list) else []
    except (OSError, ValueError):
        history = []
    go, reason = decide(os.environ.get("EVENT", ""), history, datetime.now(timezone.utc))
    print(reason)
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as fh:
            fh.write(f"go={'true' if go else 'false'}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
