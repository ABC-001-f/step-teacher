"""Render lesson scripts locally and grab the "full board" frames for checking by eye.

Run from ``backend/``:
    python -m app.preview ../automation/ready/some-lesson.json [more.json ...] [--out DIR] [--size 1280x720]

For each script: validate -> new project -> narration -> MP4 -> one JPEG per full board
(just before every clear, and at the end of every scene). Prints the frame paths.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import autopilot, review, storage
from .normalize import validate


def preview(path: Path, out_root: Path, size: tuple[int, int]) -> list[Path]:
    report = validate(path.read_text(encoding="utf-8"))
    if not (report.ok and report.script):
        for e in report.errors:
            print(f"  ERROR {e['path']}: {e['message']}")
        raise SystemExit(f"{path.name}: script does not validate")
    for w in report.warnings:
        print(f"  warning: {w}")
    cfg = autopilot.load_config()
    pid, _ = autopilot.create_project(report.script)
    autopilot.narrate(pid, cfg)
    video = autopilot.render(pid, "video", cfg, *size)
    data, _ = storage.load_script(pid)
    shots = review.snapshot_times(data, max_frames=40)
    out = out_root / path.stem
    frames = review.grab_frames(video, shots, out)
    print(f"{path.name}: {len(data['scenes'])} scenes, {float(data.get('duration') or 0):.0f}s, video {video}")
    paths = []
    for i, (s, _) in enumerate(frames):
        p = out / f"frame_{i + 1:02d}.jpg"
        paths.append(p)
        print(f"  {p}  <- {s['scene']} at {s['t']:.1f}s ({s['why']})")
    return paths


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("scripts", nargs="+", type=Path)
    ap.add_argument("--out", type=Path, default=autopilot.OUT / "preview")
    ap.add_argument("--size", default="1280x720")
    args = ap.parse_args(argv)
    w, h = (int(v) for v in args.size.lower().split("x"))
    autopilot.start_server()
    for p in args.scripts:
        preview(p.resolve(), args.out.resolve(), (w, h))
    return 0


if __name__ == "__main__":
    sys.exit(main())
