"""E-mail the result of an autopilot run (standard library only, so it works even if setup failed).

Environment (GitHub secrets): SMTP_SERVER, SMTP_PORT (465 = SSL, otherwise STARTTLS),
SMTP_USERNAME, SMTP_PASSWORD, NOTIFY_EMAIL (comma separated recipients; defaults to SMTP_USERNAME).
Optional: JOB_STATUS (GitHub job status), RUN_URL, SUMMARY_FILE.
"""
from __future__ import annotations

import html
import json
import os
import smtplib
import ssl
import sys
from email.message import EmailMessage
from pathlib import Path


def shorts_studio_links(s: dict) -> list[tuple[int, str]]:
    """(number, YouTube Studio edit URL) of every Short that reached YouTube.

    YouTube does not make links in Shorts clickable and the API cannot set a Short's
    "Related video", so the e-mail links straight to the page where it is set by hand."""
    out = []
    for i, sh in enumerate(s.get("shorts") or [], 1):
        url = str(sh.get("youtubeUrl") or "")
        vid = url.rstrip("/").rsplit("/", 1)[-1].split("?")[0] if url else ""
        if vid:
            out.append((i, f"https://studio.youtube.com/video/{vid}/edit"))
    return out


def main() -> int:
    server = os.environ.get("SMTP_SERVER", "").strip()
    user = os.environ.get("SMTP_USERNAME", "").strip()
    password = os.environ.get("SMTP_PASSWORD", "")
    to = [a.strip() for a in (os.environ.get("NOTIFY_EMAIL") or user).split(",") if a.strip()]
    if not (server and user and password and to):
        print("E-mail not configured (set SMTP_SERVER, SMTP_USERNAME, SMTP_PASSWORD, NOTIFY_EMAIL); skipping.")
        return 0

    summary_file = Path(os.environ.get("SUMMARY_FILE", "autopilot-out/summary.json"))
    try:
        s = json.loads(summary_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        s = {"status": "failed", "error": "the pipeline stopped before writing a summary (setup or install step failed)"}
    job = os.environ.get("JOB_STATUS", "")
    ok = s.get("status") == "success" and job in ("", "success")
    if s.get("status") == "success" and not ok:
        s["error"] = f"the video was made but a later workflow step ended with status '{job}'"
    run_url = os.environ.get("RUN_URL", "")

    name = s.get("youtubeTitle") or s.get("title") or s.get("topic") or "lesson"
    subject = f"✅ Step Teacher: video ready – {name}" if ok else f"❌ Step Teacher: run failed – {name}"
    fields = [
        ("Status", "success" if ok else "failed"),
        ("Topic", s.get("topic")),
        ("Title", s.get("youtubeTitle") or s.get("title")),
        ("Video length", f"{s['duration']} s" if s.get("duration") else None),
        ("File", f"{s.get('video')} ({s.get('sizeMB')} MB)" if s.get("video") else None),
        ("YouTube", (f"{s['youtubeUrl']} ({s.get('youtubePrivacy', 'uploaded')})"
                     + (f" (goes public {s['youtubePublishAt'].replace('T', ' ').rstrip('Z')} UTC)"
                        if s.get("youtubePublishAt") else "") if s.get("youtubeUrl")
                     else ("not uploaded (YouTube secrets not set)" if ok else None))),
        *[(f"Short {i}", (f"{sh['youtubeUrl']} – {sh.get('title') or ''}"
                          + (f" (goes public {sh['publishAt'].replace('T', ' ').rstrip('Z')} UTC)" if sh.get("publishAt") else "")
                          if sh.get("youtubeUrl")
                          else f"not posted ({sh.get('error') or sh.get('status')})"))
          for i, sh in enumerate(s.get("shorts") or [], 1)],
        ("Gemini model", s.get("model")),
        ("Failed at step", None if ok else s.get("step")),
        ("Error", None if ok else s.get("error")),
        ("Run time", f"{s['minutes']} min" if s.get("minutes") is not None else None),
    ]
    fields = [(k, str(v)) for k, v in fields if v not in (None, "")]
    text = "\n".join(f"{k}: {v}" for k, v in fields)
    studio = shorts_studio_links(s)
    if studio:
        text += ("\n\nMake the Shorts clickable (about 20 s each): open each link, go to Related video, "
                 f"choose the main video ({s.get('youtubeUrl')}) and click Save.\n"
                 + "\n".join(f"Short {i} in YouTube Studio: {u}" for i, u in studio))
    if run_url:
        text += f"\n\nRun details and downloads: {run_url}"
    if not ok and s.get("traceback"):
        text += "\n\n--- traceback ---\n" + s["traceback"]
    if s.get("warnings"):
        text += "\n\nWarnings:\n" + "\n".join(f"- {w}" for w in s["warnings"][:20])

    rows = "".join(
        f"<tr><td style='padding:4px 12px 4px 0;color:#666'>{html.escape(k)}</td><td style='padding:4px 0'>{html.escape(v)}</td></tr>"
        for k, v in fields
    )
    color = "#16a34a" if ok else "#dc2626"
    body = (
        f"<div style='font-family:Segoe UI,Arial,sans-serif;font-size:14px'>"
        f"<h2 style='color:{color};margin:0 0 12px'>{'Video ready' if ok else 'Run failed'}</h2>"
        f"<table style='border-collapse:collapse'>{rows}</table>"
        + (("<p style='margin:14px 0 4px'><b>Make the Shorts clickable</b> (about 20 s each): open each link, "
            "go to <b>Related video</b>, choose the main video"
            + (f" (<a href='{html.escape(s['youtubeUrl'])}'>{html.escape(s['youtubeUrl'])}</a>)" if s.get("youtubeUrl") else "")
            + " and click <b>Save</b>.</p><ul style='margin:0'>"
            + "".join(f"<li><a href='{html.escape(u)}'>Short {i}: set Related video in YouTube Studio</a></li>"
                      for i, u in studio)
            + "</ul>") if studio else "")
        + (f"<p><a href='{html.escape(run_url)}'>Open the workflow run (logs and video download)</a></p>" if run_url else "")
        + (f"<pre style='background:#f4f4f5;padding:10px;font-size:12px;white-space:pre-wrap'>{html.escape(s['traceback'])}</pre>"
           if not ok and s.get("traceback") else "")
        + "</div>"
    )

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = user
    msg["To"] = ", ".join(to)
    msg.set_content(text)
    msg.add_alternative(body, subtype="html")

    port = int(os.environ.get("SMTP_PORT") or 465)
    ctx = ssl.create_default_context()
    try:
        if port == 465:
            with smtplib.SMTP_SSL(server, port, context=ctx, timeout=60) as smtp:
                smtp.login(user, password)
                smtp.send_message(msg)
        else:
            with smtplib.SMTP(server, port, timeout=60) as smtp:
                smtp.starttls(context=ctx)
                smtp.login(user, password)
                smtp.send_message(msg)
    except (OSError, smtplib.SMTPException) as exc:
        print(f"Could not send e-mail: {exc}")
        return 1
    print(f"E-mail sent to {len(to)} recipient(s): {subject}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
