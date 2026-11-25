"""TTS engine interface."""
from __future__ import annotations

from pathlib import Path


class TTSError(RuntimeError):
    pass


class TTSEngine:
    id: str = ""
    name: str = ""
    offline: bool = False
    ext: str = ".mp3"
    note: str = ""

    def available(self) -> bool:
        raise NotImplementedError

    def list_voices(self) -> list[dict]:
        """[{id, name, locale, gender}]"""
        raise NotImplementedError

    def default_voice(self) -> str:
        raise NotImplementedError

    def synthesize(self, text: str, out_path_without_ext: Path, voice: str | None, rate: int = 0) -> Path:
        """Write speech for ``text`` to ``out_path_without_ext + self.ext`` and return the path."""
        raise NotImplementedError

    def info(self) -> dict:
        return {"id": self.id, "name": self.name, "available": self.available(), "offline": self.offline, "note": self.note}
