"""Visual check of a rendered lesson with Gemini (used by the autopilot).

1. Pick the moments when each board is full: just before every "clear" transition and at the
   end of every scene.
2. Grab those frames from the MP4 with ffmpeg (small JPEGs).
3. Send all frames plus the script in ONE Gemini request and ask for layout/maths problems.
4. The autopilot asks Gemini to rewrite the scenes with major problems and renders again.

Cost: one Gemini request with ~10-16 small images (a few thousand tokens) per video, plus one
request per scene that needs fixing.
"""
from __future__ import annotations

import glob
import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import Callable

from . import config

FRAME_WIDTH = 1280


def find_ffmpeg() -> str | None:
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    root = config.REPO_ROOT / "studio" / "node_modules" / "@remotion"
    for pattern in ("compositor-*/ffmpeg.exe", "compositor-*/ffmpeg"):
        hits = sorted(glob.glob(str(root / pattern)))
        if hits:
            return hits[0]
    return None


def snapshot_times(data: dict, max_frames: int = 14) -> list[dict]:
    """[{"scene": id, "title": ..., "t": seconds, "why": ...}] in video order."""
    shots: list[dict] = []
    offset = 0.0
    for sc in data.get("scenes") or []:
        dur = float(sc.get("duration") or 0)
        tail = float(sc.get("tail") if sc.get("tail") is not None else 1.0)
        for ev in sc.get("events") or []:
            if ev.get("type") == "transition" and float(ev.get("start") or 0) > 0.8:
                shots.append({"scene": sc.get("id"), "title": sc.get("title", ""),
                              "t": offset + float(ev["start"]) - 0.15, "why": "board full, just before it is cleared"})
        if dur > 0.5:
            end_events = max(0.0, dur - tail)
            shots.append({"scene": sc.get("id"), "title": sc.get("title", ""),
                          "t": offset + end_events + min(0.3, tail * 0.3), "why": "end of the scene"})
        offset += dur
    if len(shots) > max_frames:  # keep scene ends, thin out the rest evenly
        ends = [s for s in shots if s["why"] == "end of the scene"]
        if len(ends) >= max_frames:
            step = len(ends) / max_frames
            shots = [ends[int(i * step)] for i in range(max_frames)]
        else:
            others = [s for s in shots if s not in ends]
            room = max_frames - len(ends)
            step = len(others) / room
            keep = [others[int(i * step)] for i in range(room)]
            shots = sorted(ends + keep, key=lambda s: s["t"])
    return shots


def grab_frames(video: Path, shots: list[dict], out_dir: Path) -> list[tuple[dict, bytes]]:
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        raise RuntimeError("ffmpeg not found (needed to grab frames for the visual check)")
    env = dict(os.environ)
    if "node_modules" in ffmpeg:  # Remotion's bundled ffmpeg loads its libraries from its own folder
        d = str(Path(ffmpeg).parent)
        env["LD_LIBRARY_PATH"] = d + os.pathsep + env.get("LD_LIBRARY_PATH", "")
        env["PATH"] = d + os.pathsep + env.get("PATH", "")
    out_dir.mkdir(parents=True, exist_ok=True)
    frames = []
    for i, s in enumerate(shots):
        jpg = out_dir / f"frame_{i + 1:02d}.jpg"
        cmd = [ffmpeg, "-v", "error", "-y", "-ss", f"{max(0.0, s['t']):.2f}", "-i", str(video),
               "-frames:v", "1", "-vf", f"scale={FRAME_WIDTH}:-2", "-q:v", "4", str(jpg)]
        subprocess.run(cmd, check=False, capture_output=True, timeout=120, env=env)
        if jpg.exists() and jpg.stat().st_size > 0:
            frames.append((s, jpg.read_bytes()))
    return frames


def review_prompt(script: dict, frames: list[dict]) -> str:
    from .prompts import _strip_runtime

    canvas = script.get("canvas") or {}
    w, h = int(canvas.get("width", 1920)), int(canvas.get("height", 1080))
    listing = "\n".join(
        f'Image {i + 1}: scene "{f["scene"]}" ({f["title"]}) at {f["t"]:.1f}s - {f["why"]}'
        for i, f in enumerate(frames))
    return "\n\n".join([
        "You are the quality checker for an educational YouTube channel that makes blackboard-style lesson videos "
        "(black board, coloured handwriting, LaTeX equations, graphs and diagrams).",
        f"The images are frames from the finished video, in order:\n{listing}",
        f"THE SCRIPT the video was rendered from (positions are pixels on a {w}x{h} board, origin top-left):\n"
        + json.dumps(_strip_runtime(script), ensure_ascii=False, separators=(",", ":")),
        "Check every frame for problems a viewer would notice:\n"
        "- text, equations, graphs or diagrams overlapping each other\n"
        "- anything cut off at the edges of the board, or written outside it\n"
        "- broken maths rendering (red error text, raw LaTeX like \\frac shown as code, missing symbols, boxes)\n"
        "- an empty square or box (tofu) where a symbol should be, e.g. in place of ¬ ∧ ∨ → ↔ ≡ ∀ ∃ ∈ θ: this is MAJOR; "
        "the fix is an equation event with LaTeX (\\neg \\land \\lor \\to \\leftrightarrow \\equiv \\forall \\exists \\in \\theta)\n"
        "- maths typed as plain text instead of real notation: a caret (8^(2/3), x^2, 10^-9) or sqrt(...) on the board "
        "is MAJOR; the fix is to turn that event into an equation event with LaTeX\n"
        "- wrong mathematics or wrong facts on the board, or a board that does not match what the script says\n"
        "- a board so crowded or small that it cannot be read; an empty board where content should be\n"
        "Ignore: the small 'Like & Subscribe' animation, the app or 'full lesson' ribbon at the very bottom or top,the handwriting style, and tiny cosmetic issues.\n"
        'Severity "major" = a viewer would be confused or it looks broken; "minor" = it could be nicer.',
        'Respond with ONLY JSON: {"problems": [{"scene": "scene id", "severity": "major"|"minor", '
        '"issue": "what is wrong, naming the event ids involved", '
        '"fix": "a concrete instruction to fix it, e.g. move event eq3 to y=520 / shorten line w2 / fix the LaTeX of eq5"}]}. '
        'If everything is fine respond {"problems": []}.',
    ])


def check(video: Path, script: dict, out_dir: Path, *, max_frames: int = 14,
          log: Callable[[str], None] = print) -> list[dict]:
    """Return Gemini's list of problems (empty = looks fine)."""
    from . import gemini

    shots = snapshot_times(script, max_frames=max_frames)
    frames = grab_frames(video, shots, out_dir)
    if not frames:
        raise RuntimeError("no frames could be grabbed from the video")
    log(f"Visual check: sending {len(frames)} frames to Gemini")
    data, model = gemini.generate_json(
        review_prompt(script, [s for s, _ in frames]),
        images=[("image/jpeg", b) for _, b in frames], temperature=0.2, attempts=5, log=log)
    problems = data.get("problems") if isinstance(data, dict) else None
    out = []
    for p in problems or []:
        if isinstance(p, dict) and p.get("scene") and p.get("issue"):
            out.append({"scene": str(p["scene"]), "severity": str(p.get("severity") or "minor").lower(),
                        "issue": str(p["issue"]), "fix": str(p.get("fix") or "")})
    return out


def fix_scenes(script: dict, problems: list[dict], *, max_scenes: int = 4,
               log: Callable[[str], None] = print) -> tuple[dict, list[str]]:
    """Ask Gemini to rewrite every scene with a major problem. Returns (new script, fixed scene ids)."""
    from . import gemini
    from .prompts import scene_prompt

    by_scene: dict[str, list[dict]] = {}
    for p in problems:
        if p["severity"] == "major":
            by_scene.setdefault(p["scene"], []).append(p)
    ids = {sc.get("id") for sc in script.get("scenes") or []}
    new = json.loads(json.dumps(script))
    fixed: list[str] = []
    for sid, items in list(by_scene.items())[:max_scenes]:
        if sid not in ids:
            continue
        instruction = ("A visual check of the rendered video found these problems in this scene. Fix them, and keep "
                       "everything else the same:\n" + "\n".join(f"- {p['issue']} -> {p['fix']}" for p in items))
        try:
            scene, _ = gemini.generate_json(scene_prompt(script, sid, instruction), temperature=0.4, attempts=4, log=log)
        except Exception as exc:  # keep the old scene
            log(f"Visual check: could not rewrite {sid}: {exc}")
            continue
        if not isinstance(scene, dict) or not isinstance(scene.get("events"), list):
            continue
        scene["id"] = sid
        new["scenes"] = [scene if sc.get("id") == sid else sc for sc in new["scenes"]]
        fixed.append(sid)
    return new, fixed
