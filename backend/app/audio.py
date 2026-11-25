"""Audio helpers: measure durations (mutagen for compressed formats, ``wave`` for WAV)."""
from __future__ import annotations

import wave
from pathlib import Path

AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".flac", ".webm"}


class AudioError(ValueError):
    pass


def measure_duration(path: str | Path) -> float:
    """Length of an audio file in seconds. Raises AudioError when it cannot be read."""
    p = Path(path)
    if not p.exists():
        raise AudioError(f"audio file not found: {p.name}")
    if p.stat().st_size == 0:
        raise AudioError(f"audio file is empty: {p.name}")
    ext = p.suffix.lower()
    if ext == ".wav":
        try:
            with wave.open(str(p), "rb") as w:
                frames, rate = w.getnframes(), w.getframerate()
                if rate > 0:
                    return round(frames / float(rate), 3)
        except (wave.Error, EOFError):
            pass  # e.g. WAVE_FORMAT_EXTENSIBLE / float WAVs: let mutagen try
    try:
        import mutagen

        f = mutagen.File(str(p))
    except Exception as exc:  # mutagen raises many different error types
        raise AudioError(f"cannot read audio file {p.name}: {exc}") from None
    if f is None or getattr(f, "info", None) is None or not getattr(f.info, "length", None):
        raise AudioError(f"unsupported or unreadable audio file: {p.name}")
    return round(float(f.info.length), 3)
