"""Windows offline voices (System.Speech / SAPI 5) driven through PowerShell."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from .base import TTSEngine, TTSError

_SPEAK_PS1 = r"""
param([string]$InFile, [string]$OutFile, [string]$Voice = "", [int]$Rate = 0)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  if ($Voice -ne "") { $s.SelectVoice($Voice) }
  $s.Rate = $Rate
  $s.Volume = 100
  $s.SetOutputToWaveFile($OutFile)
  $text = [System.IO.File]::ReadAllText($InFile, [System.Text.Encoding]::UTF8)
  $s.Speak($text)
} finally {
  $s.Dispose()
}
"""

_VOICES_PS1 = r"""
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$list = @()
foreach ($v in $s.GetInstalledVoices()) {
  if ($v.Enabled) {
    $i = $v.VoiceInfo
    $list += [pscustomobject]@{ id = $i.Name; name = $i.Name; locale = $i.Culture.Name; gender = $i.Gender.ToString() }
  }
}
$s.Dispose()
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
ConvertTo-Json -InputObject @($list) -Compress
"""

_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


def _powershell() -> str | None:
    return shutil.which("powershell") or shutil.which("powershell.exe") or shutil.which("pwsh")


def _run_ps(script: str, args: list[str], timeout: int) -> subprocess.CompletedProcess:
    ps = _powershell()
    if not ps:
        raise TTSError("PowerShell not found")
    fd, path = tempfile.mkstemp(suffix=".ps1", prefix="stepteacher_")
    try:
        with os.fdopen(fd, "w", encoding="utf-8-sig") as fh:
            fh.write(script)
        return subprocess.run(
            [ps, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path, *args],
            capture_output=True,
            timeout=timeout,
            creationflags=_NO_WINDOW,
        )
    except subprocess.TimeoutExpired as exc:
        raise TTSError("Windows speech timed out") from exc
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


class SapiEngine(TTSEngine):
    id = "sapi"
    name = "Windows voices (offline)"
    offline = True
    ext = ".wav"
    note = "Built-in Windows voices. Works offline; sounds more robotic than Edge voices."

    _voices: list[dict] | None = None

    def available(self) -> bool:
        return sys.platform == "win32" and _powershell() is not None

    def list_voices(self) -> list[dict]:
        if not self.available():
            return []
        if SapiEngine._voices is not None:
            return SapiEngine._voices
        try:
            res = _run_ps(_VOICES_PS1, [], timeout=30)
            out = res.stdout.decode("utf-8", "replace").strip()
            data = json.loads(out) if out else []
            if isinstance(data, dict):
                data = [data]
            voices = [v for v in data if isinstance(v, dict) and v.get("id")]
        except (TTSError, ValueError):
            voices = []
        SapiEngine._voices = voices
        return voices

    def default_voice(self) -> str:
        voices = self.list_voices()
        return voices[0]["id"] if voices else ""

    def synthesize(self, text: str, out_path_without_ext: Path, voice: str | None, rate: int = 0) -> Path:
        if not self.available():
            raise TTSError("Windows speech (SAPI) is only available on Windows")
        if not text.strip():
            raise TTSError("nothing to say (empty text)")
        installed = {v["id"] for v in self.list_voices()}
        if voice and installed and voice not in installed:
            voice = ""  # e.g. an Edge voice id: use the system default voice instead
        out = Path(str(out_path_without_ext) + self.ext)
        out.parent.mkdir(parents=True, exist_ok=True)
        sapi_rate = max(-10, min(10, round((rate or 0) / 10)))
        fd, txt = tempfile.mkstemp(suffix=".txt", prefix="stepteacher_")
        tmp_out = out.with_name(out.stem + ".part.wav")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(text)
            res = _run_ps(_SPEAK_PS1, ["-InFile", txt, "-OutFile", str(tmp_out), "-Voice", voice or "", "-Rate", str(sapi_rate)], timeout=300)
            if res.returncode != 0 or not tmp_out.exists() or tmp_out.stat().st_size <= 44:
                err = res.stderr.decode("utf-8", "replace").strip().splitlines()
                raise TTSError("Windows speech failed: " + (err[0] if err else f"exit code {res.returncode}"))
            tmp_out.replace(out)
        finally:
            for p in (Path(txt), tmp_out):
                try:
                    p.unlink()
                except OSError:
                    pass
        return out
