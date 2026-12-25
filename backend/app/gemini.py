"""Minimal Google Gemini client used only by the unattended autopilot (``app.autopilot``).

The interactive studio still works without any API key (prompt -> paste workflow). The
autopilot runs on GitHub Actions and needs ``GEMINI_API_KEY`` (a repository secret).

Retry policy: network errors, HTTP 408/429/5xx, empty or blocked answers are retried with
exponential backoff (honouring the server's retry delay when it gives one); after two failures
in a row the next model in the list is tried. HTTP 404 (model not available) drops that model.
Bad requests / invalid keys fail fast.
"""
from __future__ import annotations

import base64
import json
import os
import random
import re
import time
from typing import Callable

import httpx

API = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
DEFAULT_MODELS = ("gemini-flash-latest", "gemini-2.5-flash", "gemini-flash-lite-latest")
RETRY_STATUS = {408, 429, 500, 502, 503, 504}


class GeminiError(RuntimeError):
    pass


def is_outage(error: object) -> bool:
    """A recorded error that was Gemini's limit or an outage, not a problem with the lesson."""
    text = str(error or "")
    return text.startswith("GeminiError") and bool(re.search(r"HTTP (408|429|5\d\d)\b|network error", text))


def models_from_env() -> list[str]:
    raw = os.environ.get("GEMINI_MODEL", "").strip()
    picked = [m.strip() for m in raw.split(",") if m.strip()] if raw else []
    return picked + [m for m in DEFAULT_MODELS if m not in picked]


def _retry_after(resp: httpx.Response) -> float | None:
    h = resp.headers.get("retry-after")
    if h:
        try:
            return float(h)
        except ValueError:
            pass
    try:
        for d in resp.json().get("error", {}).get("details", []):
            delay = d.get("retryDelay")
            if delay:
                m = re.match(r"([\d.]+)s", delay)
                if m:
                    return float(m.group(1))
    except (ValueError, AttributeError):
        pass
    return None


def _error_text(resp: httpx.Response) -> str:
    try:
        return resp.json().get("error", {}).get("message") or resp.text[:300]
    except ValueError:
        return resp.text[:300]


def _answer_text(data: dict) -> str:
    cands = data.get("candidates") or []
    if not cands:
        reason = (data.get("promptFeedback") or {}).get("blockReason")
        raise GeminiError(f"no answer (prompt blocked: {reason})" if reason else "no answer in response")
    cand = cands[0]
    parts = (cand.get("content") or {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts if not p.get("thought"))
    if not text.strip():
        raise GeminiError(f"empty answer (finishReason={cand.get('finishReason')})")
    if cand.get("finishReason") == "MAX_TOKENS":
        raise GeminiError("answer was cut off (MAX_TOKENS)")
    return text


def generate(
    prompt: str,
    *,
    api_key: str | None = None,
    models: list[str] | None = None,
    json_mode: bool = True,
    temperature: float = 0.7,
    max_output_tokens: int = 65536,
    images: list[tuple[str, bytes]] | None = None,
    attempts: int = 8,
    base_delay: float = 5.0,
    max_delay: float = 90.0,
    timeout: float = 300.0,
    log: Callable[[str], None] = print,
    sleep: Callable[[float], None] = time.sleep,
    client: httpx.Client | None = None,
) -> tuple[str, str]:
    """Send one prompt and return ``(answer text, model used)``; retries transient failures.

    ``images``: optional ``(mime type, bytes)`` pairs sent with the prompt (one request in all).
    """
    key = api_key or os.environ.get("GEMINI_API_KEY", "")
    if not key:
        raise GeminiError("GEMINI_API_KEY is not set")
    queue = list(models or models_from_env())
    parts: list[dict] = [{"text": prompt}]
    for mime, data in images or []:
        parts.append({"inline_data": {"mime_type": mime, "data": base64.b64encode(data).decode("ascii")}})
    body: dict = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {"temperature": temperature, "maxOutputTokens": max_output_tokens},
    }
    if json_mode:
        body["generationConfig"]["responseMimeType"] = "application/json"
    own = client is None
    http = client or httpx.Client(timeout=timeout)
    last = "no attempt made"
    try:
        tries = 0
        streak = 0  # consecutive failures of the current model
        while queue and tries < attempts:
            model = queue[0]
            tries += 1
            wait: float | None = None
            try:
                resp = http.post(API.format(model=model), headers={"x-goog-api-key": key}, json=body)
            except httpx.HTTPError as exc:
                last = f"{model}: network error {type(exc).__name__}: {exc}"
            else:
                if resp.status_code == 200:
                    try:
                        return _answer_text(resp.json()), model
                    except (GeminiError, ValueError) as exc:
                        last = f"{model}: {exc}"
                elif resp.status_code == 404:
                    last = f"{model}: model not available ({_error_text(resp)})"
                    log(f"[gemini] {last}; trying the next model")
                    queue.pop(0)
                    streak = 0
                    tries -= 1  # switching model is not a failed attempt
                    continue
                elif resp.status_code in RETRY_STATUS:
                    last = f"{model}: HTTP {resp.status_code} {_error_text(resp)}"
                    wait = _retry_after(resp)
                else:
                    raise GeminiError(f"{model}: HTTP {resp.status_code} {_error_text(resp)}")
            if tries >= attempts:
                break
            streak += 1
            if streak >= 2 and len(queue) > 1:  # this model keeps failing (e.g. overloaded): rotate
                queue.append(queue.pop(0))
                streak = 0
                log(f"[gemini] switching to {queue[0]}")
            delay = min(max_delay, wait if wait is not None else base_delay * 2 ** (tries - 1)) + random.uniform(0, 2)
            log(f"[gemini] attempt {tries}/{attempts} failed ({last}); retrying in {delay:.0f}s")
            sleep(delay)
    finally:
        if own:
            http.close()
    raise GeminiError(f"Gemini failed after {tries} attempt(s): {last}")


def generate_json(prompt: str, **kw) -> tuple[object, str]:
    """Like :func:`generate` but parses the answer as JSON (lenient about code fences)."""
    text, model = generate(prompt, json_mode=True, **kw)
    cleaned = re.sub(r"^\s*```[a-zA-Z]*\s*|\s*```\s*$", "", text.strip())
    try:
        return json.loads(cleaned), model
    except ValueError as exc:
        raise GeminiError(f"{model}: answer is not valid JSON ({exc})") from None
