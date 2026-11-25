"""Free TTS engines: ``edge`` (online neural voices) and ``sapi`` (offline Windows voices).

``synthesize_with_fallback`` tries the requested engine and falls back to SAPI when
Edge fails (e.g. offline), reporting which engine was actually used.
"""
from __future__ import annotations

import asyncio
from pathlib import Path

from .base import TTSEngine, TTSError
from .edge import EdgeEngine
from .pronounce import apply_pronunciations
from .sapi import SapiEngine

ENGINES: dict[str, TTSEngine] = {"edge": EdgeEngine(), "sapi": SapiEngine()}


def get_engine(engine_id: str | None) -> TTSEngine:
    eng = ENGINES.get((engine_id or "edge").lower())
    if eng is None:
        raise TTSError(f"unknown TTS engine {engine_id!r} (available: {', '.join(ENGINES)})")
    return eng


def list_engines() -> list[dict]:
    return [e.info() for e in ENGINES.values()]


async def asynthesize(engine: TTSEngine, text: str, out_without_ext: Path, voice: str | None, rate: int) -> Path:
    if hasattr(engine, "asynthesize"):
        return await engine.asynthesize(text, out_without_ext, voice, rate)
    return await asyncio.to_thread(engine.synthesize, text, out_without_ext, voice, rate)


async def asynthesize_with_fallback(engine_id: str, text: str, out_without_ext: Path, voice: str | None, rate: int
                                    ) -> tuple[Path, str, str | None]:
    """Returns (path, engine actually used, fallback note or None)."""
    engine = get_engine(engine_id)
    try:
        return await asynthesize(engine, text, out_without_ext, voice, rate), engine.id, None
    except TTSError as exc:
        sapi = ENGINES["sapi"]
        if engine.id == "sapi" or not sapi.available():
            raise
        path = await asynthesize(sapi, text, out_without_ext, None, rate)
        return path, "sapi", f"{engine.name} failed ({exc}); used offline Windows voice instead"


def synthesize_with_fallback(engine_id: str, text: str, out_without_ext: Path, voice: str | None, rate: int
                             ) -> tuple[Path, str, str | None]:
    from .edge import _run

    return _run(asynthesize_with_fallback(engine_id, text, out_without_ext, voice, rate))


__all__ = [
    "ENGINES", "TTSEngine", "TTSError", "apply_pronunciations", "get_engine", "list_engines",
    "asynthesize", "asynthesize_with_fallback", "synthesize_with_fallback",
]
