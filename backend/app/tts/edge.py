"""Microsoft Edge neural voices via the ``edge-tts`` package (online, free, no key)."""
from __future__ import annotations

import asyncio
import json
import time
from pathlib import Path

from .. import config
from ..util import atomic_write_json
from .base import TTSEngine, TTSError

FALLBACK_VOICES = [
    {"id": "en-US-AndrewNeural", "name": "Andrew (US)", "locale": "en-US", "gender": "Male"},
    {"id": "en-US-AvaNeural", "name": "Ava (US)", "locale": "en-US", "gender": "Female"},
    {"id": "en-US-BrianNeural", "name": "Brian (US)", "locale": "en-US", "gender": "Male"},
    {"id": "en-US-EmmaNeural", "name": "Emma (US)", "locale": "en-US", "gender": "Female"},
    {"id": "en-US-ChristopherNeural", "name": "Christopher (US)", "locale": "en-US", "gender": "Male"},
    {"id": "en-US-JennyNeural", "name": "Jenny (US)", "locale": "en-US", "gender": "Female"},
    {"id": "en-GB-RyanNeural", "name": "Ryan (UK)", "locale": "en-GB", "gender": "Male"},
    {"id": "en-GB-SoniaNeural", "name": "Sonia (UK)", "locale": "en-GB", "gender": "Female"},
    {"id": "en-AU-WilliamNeural", "name": "William (Australia)", "locale": "en-AU", "gender": "Male"},
    {"id": "en-AU-NatashaNeural", "name": "Natasha (Australia)", "locale": "en-AU", "gender": "Female"},
    {"id": "en-NG-AbeoNeural", "name": "Abeo (Nigeria)", "locale": "en-NG", "gender": "Male"},
    {"id": "en-NG-EzinneNeural", "name": "Ezinne (Nigeria)", "locale": "en-NG", "gender": "Female"},
    {"id": "en-IN-PrabhatNeural", "name": "Prabhat (India)", "locale": "en-IN", "gender": "Male"},
    {"id": "en-IN-NeerjaNeural", "name": "Neerja (India)", "locale": "en-IN", "gender": "Female"},
]
CACHE_MAX_AGE = 7 * 24 * 3600


def _rate_str(rate: int) -> str:
    rate = max(-50, min(100, int(rate or 0)))
    return f"{rate:+d}%"


class EdgeEngine(TTSEngine):
    id = "edge"
    name = "Microsoft Edge neural voices"
    offline = False
    ext = ".mp3"
    note = "Natural neural voices. Free, no key, needs an internet connection."

    def available(self) -> bool:
        try:
            import edge_tts  # noqa: F401
        except ImportError:
            return False
        return True

    def default_voice(self) -> str:
        return "en-US-AndrewNeural"

    @property
    def _cache(self) -> Path:
        return config.settings.data_dir / "edge_voices.json"

    def _read_cache(self) -> list[dict] | None:
        try:
            data = json.loads(self._cache.read_text(encoding="utf-8"))
            return data if isinstance(data, list) and data else None
        except (OSError, ValueError):
            return None

    def list_voices(self, refresh: bool = False) -> list[dict]:
        cached = self._read_cache()
        fresh = False
        try:
            fresh = time.time() - self._cache.stat().st_mtime < CACHE_MAX_AGE
        except OSError:
            pass
        if cached and fresh and not refresh:
            return cached
        try:
            import edge_tts

            async def fetch():
                return await asyncio.wait_for(edge_tts.list_voices(), timeout=10)

            raw = _run(fetch())
            voices = []
            for v in raw:
                short = v.get("ShortName") or v.get("Name")
                if not short:
                    continue
                friendly = v.get("FriendlyName") or short
                friendly = friendly.replace("Microsoft ", "").replace(" Online (Natural)", "")
                voices.append({"id": short, "name": friendly, "locale": v.get("Locale", ""), "gender": v.get("Gender", "")})
            voices.sort(key=lambda x: (not x["locale"].startswith("en-"), x["locale"], x["id"]))
            if voices:
                atomic_write_json(self._cache, voices)
                return voices
        except Exception:
            pass
        return cached or list(FALLBACK_VOICES)

    async def asynthesize(self, text: str, out_path_without_ext: Path, voice: str | None, rate: int = 0) -> Path:
        try:
            import edge_tts
        except ImportError as exc:
            raise TTSError("edge-tts is not installed") from exc
        if not text.strip():
            raise TTSError("nothing to say (empty text)")
        out = Path(str(out_path_without_ext) + self.ext)
        out.parent.mkdir(parents=True, exist_ok=True)
        tmp = out.with_name(out.name + ".part")
        try:
            comm = edge_tts.Communicate(text, voice or self.default_voice(), rate=_rate_str(rate))
            await asyncio.wait_for(comm.save(str(tmp)), timeout=120)
            if not tmp.exists() or tmp.stat().st_size == 0:
                raise TTSError("Edge TTS returned no audio")
            tmp.replace(out)
        except TTSError:
            raise
        except Exception as exc:
            raise TTSError(f"Edge TTS failed ({type(exc).__name__}: {exc}). Check the internet connection or the voice id.") from exc
        finally:
            if tmp.exists():
                try:
                    tmp.unlink()
                except OSError:
                    pass
        return out

    def synthesize(self, text: str, out_path_without_ext: Path, voice: str | None, rate: int = 0) -> Path:
        return _run(self.asynthesize(text, out_path_without_ext, voice, rate))


def _run(coro):
    """Run a coroutine from sync code (also when called from a thread of a running loop)."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)
    import concurrent.futures

    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as ex:
        return ex.submit(asyncio.run, coro).result()
