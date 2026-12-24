"""Render queue: spawns ``node studio/render/render.mjs <job.json>`` one job at a time.

render.mjs protocol (stdout, one per line): ``STATUS <bundling|rendering>``,
``PROGRESS <0..1>``, ``DONE <abs output path>``, ``ERROR <message>``; exit code 0 on success.
"""
from __future__ import annotations

import collections
import queue
import subprocess
import sys
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path

from . import config, storage
from .normalize import validate
from .schema import iter_events
from .util import atomic_write_json, slugify

LOG_LINES = 200
_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


class RenderError(ValueError):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class RenderJob:
    def __init__(self, project_id: str, kind: str, job_file: Path, output: Path, warnings: list[str]):
        self.id = uuid.uuid4().hex[:12]
        self.project_id = project_id
        self.kind = kind
        self.job_file = job_file
        self.output = output
        self.status = "queued"
        self.progress = 0.0
        self.message = "Waiting in queue"
        self.log: collections.deque[str] = collections.deque(maxlen=LOG_LINES)
        self.warnings = warnings
        self.created_at = _now()
        self.started_at: str | None = None
        self.finished_at: str | None = None
        self.output_url: str | None = None
        self.proc: subprocess.Popen | None = None
        self.cancel_requested = False
        self.error_message: str | None = None
        for w in warnings:
            self.log.append(f"WARNING {w}")

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "projectId": self.project_id,
            "kind": self.kind,
            "status": self.status,
            "progress": round(self.progress, 4),
            "message": self.message,
            "output": str(self.output) if self.status == "done" else None,
            "outputUrl": self.output_url,
            "log": list(self.log),
            "warnings": self.warnings,
            "createdAt": self.created_at,
            "startedAt": self.started_at,
            "finishedAt": self.finished_at,
        }


class RenderManager:
    def __init__(self):
        self._jobs: dict[str, RenderJob] = {}
        self._queue: queue.Queue[str] = queue.Queue()
        self._lock = threading.Lock()
        self._worker: threading.Thread | None = None

    # ------------------------------------------------------------------ submit
    def submit(self, project_id: str, kind: str = "video", width: int = 1920, height: int = 1080, fps: int = 30,
               frame: int | None = None, crf: int | None = None, thumb: dict | None = None) -> RenderJob:
        if kind not in ("video", "still"):
            raise RenderError("kind must be 'video' or 'still'")
        for name, v, lo, hi in (("width", width, 64, 7680), ("height", height, 64, 7680), ("fps", fps, 1, 120)):
            if not isinstance(v, int) or not lo <= v <= hi:
                raise RenderError(f"{name} must be an integer between {lo} and {hi}")
        if width % 2 or height % 2:
            raise RenderError("width and height must be even numbers (required by H.264)")
        crf = 18 if crf is None else int(crf)
        if not 0 <= crf <= 51:
            raise RenderError("crf must be between 0 and 51")
        pdir = storage.project_dir(project_id)
        data, _ = storage.load_script(project_id)
        report = validate(data)
        if not report.ok:
            raise RenderError("the script is invalid: " + "; ".join(f"{e['path']}: {e['message']}" for e in report.errors[:5]))
        script = report.model
        warnings = list(report.warnings)
        missing = [ev.id for sc in script.scenes for ev in iter_events(sc.events)
                   if ev.narration and ev.narration.text.strip() and not ev.narration.audio]
        if missing:
            warnings.append(
                f"{len(missing)} narrated event(s) have no audio yet (silent, estimated timing): "
                + ", ".join(missing[:10]) + (" ..." if len(missing) > 10 else "")
            )
        for sc in script.scenes:
            for ev in iter_events(sc.events):
                if ev.narration and ev.narration.audio and not (pdir / ev.narration.audio).exists():
                    warnings.append(f"audio file for event {ev.id!r} is missing: {ev.narration.audio}")
                if ev.type == "image" and not ev.src.lower().startswith(("http://", "https://")) and not (pdir / ev.src).exists():
                    warnings.append(f"image file for event {ev.id!r} is missing: {ev.src}")

        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        if kind == "video":
            output = pdir / "exports" / f"{slugify(script.title)}_{width}x{height}_{fps}fps_{stamp}.mp4"
        else:
            output = pdir / "thumbnails" / "thumb.jpg"
        output.parent.mkdir(parents=True, exist_ok=True)
        from .util import dump_script

        script_dict = dump_script(script)
        base = config.settings.base_url
        job_data = {
            "kind": kind,
            "compositionId": "Lesson" if kind == "video" else "Thumbnail",
            "props": {
                "script": script_dict,
                "assetBase": f"{base}/files/{project_id}/",
                "apiBase": base,
                "output": {"width": width, "height": height, "fps": fps},
                "thumbnail": {"title": script.title, "subtitle": script.topic or script.description or "",
                              "frame": int(frame or 0),
                              # audience / subject / badge (see studio/src/video/thumbArt.tsx)
                              **{k: v for k, v in (thumb or {}).items() if v}},
            },
            "output": output.resolve().as_posix(),
            "frame": int(frame or 0),
            "scale": 2 if kind == "still" else 1,  # thumbnails at 2x (e.g. 2560x1440)
            "crf": crf,
            "concurrency": None,
        }
        jobs_dir = pdir / "exports" / ".jobs"
        job = RenderJob(project_id, kind, jobs_dir / "pending.json", output, warnings)
        job.job_file = jobs_dir / f"{job.id}.json"
        atomic_write_json(job.job_file, job_data)
        with self._lock:
            self._jobs[job.id] = job
        self._queue.put(job.id)
        self._ensure_worker()
        return job

    # ------------------------------------------------------------------ queries
    def get(self, job_id: str) -> RenderJob | None:
        return self._jobs.get(job_id)

    def list(self, project_id: str | None = None) -> list[RenderJob]:
        with self._lock:
            jobs = list(self._jobs.values())
        if project_id:
            jobs = [j for j in jobs if j.project_id == project_id]
        jobs.sort(key=lambda j: j.created_at, reverse=True)
        return jobs

    def cancel(self, job_id: str) -> RenderJob:
        job = self._jobs.get(job_id)
        if job is None:
            raise KeyError(job_id)
        if job.status in ("done", "error", "cancelled"):
            return job
        job.cancel_requested = True
        if job.status == "queued":
            job.status = "cancelled"
            job.message = "Cancelled"
            job.finished_at = _now()
        elif job.proc is not None:
            _kill_tree(job.proc)
        return job

    # ------------------------------------------------------------------ worker
    def _ensure_worker(self) -> None:
        with self._lock:
            if self._worker is None or not self._worker.is_alive():
                self._worker = threading.Thread(target=self._loop, name="render-worker", daemon=True)
                self._worker.start()

    def _loop(self) -> None:
        while True:
            job_id = self._queue.get()
            job = self._jobs.get(job_id)
            if job is None or job.cancel_requested:
                continue
            try:
                self._run(job)
            except Exception as exc:  # never let the worker die
                job.status = "error"
                job.message = f"internal error: {exc}"
                job.finished_at = _now()

    def _run(self, job: RenderJob) -> None:
        studio = config.settings.studio_dir
        script = studio / "render" / "render.mjs"
        job.started_at = _now()
        if not script.exists():
            self._fail(job, f"renderer not found: {script}")
            return
        cmd = [config.settings.node_bin, str(script), str(job.job_file)]
        job.status = "bundling"
        job.message = "Starting renderer"
        job.log.append("$ " + " ".join(cmd))
        try:
            job.proc = subprocess.Popen(
                cmd, cwd=str(studio), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                text=True, encoding="utf-8", errors="replace", bufsize=1, creationflags=_NO_WINDOW,
            )
        except OSError as exc:
            self._fail(job, f"could not start Node.js ({config.settings.node_bin}): {exc}")
            return
        done_path: str | None = None
        assert job.proc.stdout is not None
        for raw in job.proc.stdout:
            line = raw.rstrip("\r\n")
            if not line:
                continue
            job.log.append(line)
            head, _, rest = line.partition(" ")
            if head == "STATUS":
                st = rest.strip().lower()
                if st in ("bundling", "rendering"):
                    job.status = st
                job.message = rest.strip().capitalize()
            elif head == "PROGRESS":
                try:
                    job.progress = max(0.0, min(1.0, float(rest)))
                    job.message = f"Rendering {job.progress * 100:.0f}%"
                except ValueError:
                    pass
            elif head == "DONE":
                done_path = rest.strip()
            elif head == "ERROR":
                job.error_message = rest.strip()
        rc = job.proc.wait()
        job.finished_at = _now()
        if job.cancel_requested:
            job.status = "cancelled"
            job.message = "Cancelled"
            if job.kind == "video":
                try:
                    job.output.unlink(missing_ok=True)
                except OSError:
                    pass
            return
        out = Path(done_path) if done_path else job.output
        if rc == 0 and out.exists():
            job.output = out
            job.status = "done"
            job.progress = 1.0
            job.message = "Finished"
            pdir = storage.project_dir(job.project_id)
            try:
                rel = out.resolve().relative_to(pdir.resolve()).as_posix()
                job.output_url = f"/files/{job.project_id}/{rel}"
            except ValueError:
                job.output_url = None
            if job.kind == "still":
                try:
                    storage.update_meta(job.project_id, thumbnail="thumbnails/thumb.jpg")
                except Exception:
                    pass
                if job.output_url:
                    job.output_url += f"?v={int(out.stat().st_mtime)}"
            return
        msg = job.error_message or (f"renderer exited with code {rc}" if rc else "renderer finished without output")
        self._fail(job, msg)

    @staticmethod
    def _fail(job: RenderJob, message: str) -> None:
        job.status = "error"
        job.message = message
        job.log.append(f"ERROR {message}")
        job.finished_at = job.finished_at or _now()


def _kill_tree(proc: subprocess.Popen) -> None:
    if proc.poll() is not None:
        return
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True, creationflags=_NO_WINDOW)
    else:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


manager = RenderManager()
