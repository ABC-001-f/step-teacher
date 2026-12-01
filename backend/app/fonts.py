"""System/user font discovery with a tiny TrueType/OpenType 'name' table reader."""
from __future__ import annotations

import json
import struct
import threading
from pathlib import Path

from . import config
from .util import atomic_write_json

FONT_EXTS = {".ttf", ".otf"}
HANDWRITING_HINTS = (
    "ink free", "segoe print", "segoe script", "comic", "caveat", "kalam", "patrick", "indie", "gochi", "handlee",
    "architects", "shadows into", "permanent marker", "homemade apple", "nanum pen", "reenie", "rock salt",
    "covered by your grace", "just another hand", "amatic", "gloria", "schoolbell", "coming soon", "kristen",
    "bradley hand", "chalk", "marker", "script", "handwriting", "mv boli", "gaegu", "nothing you could do",
    "sue ellen", "waiting for the sunrise", "dawning", "zeyada", "delius", "neucha",
)
REGULAR_NAMES = ("regular", "normal", "book", "roman", "standard", "")


class FontError(ValueError):
    pass


def _decode(platform: int, raw: bytes) -> str:
    if platform in (0, 3):
        return raw.decode("utf-16-be", "replace")
    return raw.decode("mac_roman", "replace")


def read_name_table(path: str | Path) -> dict[int, str]:
    """Return {nameID: string} for the best English record of each name id.

    Preference: Windows platform (3) en-US (0x409) > other Windows > Unicode (0) > Mac (1) English.
    Raises FontError for files that are not TrueType/OpenType fonts."""
    with open(path, "rb") as fh:
        header = fh.read(12)
        if len(header) < 12:
            raise FontError("file too short")
        tag = header[:4]
        if tag == b"ttcf":
            raise FontError("font collections (.ttc) are not supported")
        if tag not in (b"\x00\x01\x00\x00", b"OTTO", b"true", b"typ1"):
            raise FontError("not a TrueType/OpenType font")
        num_tables = struct.unpack(">H", header[4:6])[0]
        if num_tables > 200:
            raise FontError("corrupt table directory")
        records = fh.read(16 * num_tables)
        name_off = name_len = None
        for i in range(num_tables):
            rec = records[i * 16 : i * 16 + 16]
            if len(rec) < 16:
                break
            if rec[:4] == b"name":
                _, name_off, name_len = struct.unpack(">III", rec[4:16])
                break
        if name_off is None:
            raise FontError("font has no 'name' table")
        fh.seek(name_off)
        table = fh.read(min(name_len, 2_000_000))
    if len(table) < 6:
        raise FontError("truncated 'name' table")
    _fmt, count, string_off = struct.unpack(">HHH", table[:6])
    best: dict[int, tuple[int, str]] = {}
    for i in range(count):
        base = 6 + i * 12
        if base + 12 > len(table):
            break
        platform, encoding, lang, name_id, length, offset = struct.unpack(">HHHHHH", table[base : base + 12])
        if platform == 3 and lang == 0x409:
            score = 0
        elif platform == 3 and (lang & 0xFF) == 0x09:
            score = 1
        elif platform == 3:
            score = 3
        elif platform == 0:
            score = 2
        elif platform == 1 and lang == 0:
            score = 4
        else:
            continue
        if platform == 3 and encoding not in (0, 1, 10):
            continue
        start = string_off + offset
        raw = table[start : start + length]
        if len(raw) != length:
            continue
        text = _decode(platform, raw).strip("\x00 ").strip()
        if not text:
            continue
        if name_id not in best or score < best[name_id][0]:
            best[name_id] = (score, text)
    return {k: v for k, (_, v) in best.items()}


def font_family(path: str | Path) -> tuple[str, str]:
    """(family, subfamily) of a font file."""
    names = read_name_table(path)
    family = names.get(1) or names.get(16) or names.get(4)
    if not family:
        raise FontError("font has no family name")
    return family, names.get(2, "")


def is_handwriting(family: str) -> bool:
    f = family.lower()
    return any(h in f for h in HANDWRITING_HINTS)


_lock = threading.Lock()
_cache: dict[str, dict] | None = None  # family(lower) -> {name, file, path, handwriting}


def _cache_file() -> Path:
    return config.settings.data_dir / "fonts_cache.json"


def _scan() -> dict[str, dict]:
    disk: dict[str, dict] = {}
    try:
        loaded = json.loads(_cache_file().read_text(encoding="utf-8"))
        if isinstance(loaded, dict):
            disk = loaded
    except (OSError, ValueError):
        pass
    new_disk: dict[str, dict] = {}
    families: dict[str, list[dict]] = {}
    for d in config.settings.fonts_dirs:
        try:
            files = list(d.rglob("*")) if d.name != "Fonts" else list(d.iterdir())
        except OSError:
            continue
        for p in files:
            if p.suffix.lower() not in FONT_EXTS:
                continue
            try:
                st = p.stat()
            except OSError:
                continue
            key = str(p)
            entry = disk.get(key)
            if not entry or entry.get("mtime") != st.st_mtime or entry.get("size") != st.st_size:
                try:
                    fam, sub = font_family(p)
                except (FontError, OSError, struct.error):
                    entry = {"mtime": st.st_mtime, "size": st.st_size, "family": None, "sub": None}
                else:
                    entry = {"mtime": st.st_mtime, "size": st.st_size, "family": fam, "sub": sub}
            new_disk[key] = entry
            if entry.get("family"):
                families.setdefault(entry["family"].lower(), []).append({"path": key, **entry})
    try:
        atomic_write_json(_cache_file(), new_disk)
    except OSError:
        pass
    result: dict[str, dict] = {}
    for fam_lower, items in families.items():
        def rank(it):
            sub = (it.get("sub") or "").lower()
            return (0 if sub in REGULAR_NAMES else 1, len(sub), Path(it["path"]).suffix.lower() != ".ttf", it["path"])

        items.sort(key=rank)
        best = items[0]
        result[fam_lower] = {
            "name": best["family"],
            "file": Path(best["path"]).name,
            "path": best["path"],
            "handwriting": is_handwriting(best["family"]),
            "files": [it["path"] for it in items],
        }
    return result


def get_fonts(refresh: bool = False) -> dict[str, dict]:
    global _cache
    with _lock:
        if _cache is None or refresh:
            _cache = _scan()
        return _cache


def list_fonts(refresh: bool = False) -> list[dict]:
    fonts = get_fonts(refresh)
    out = [{"name": f["name"], "file": f["file"], "handwriting": f["handwriting"]} for f in fonts.values()]
    out.sort(key=lambda f: (not f["handwriting"], f["name"].lower()))
    return out


def resolve_font(name: str) -> Path | None:
    """Find a font file by family name (case-insensitive) or by file name."""
    if not name:
        return None
    fonts = get_fonts()
    key = name.strip().lower()
    hit = fonts.get(key)
    if hit:
        return Path(hit["path"])
    for f in fonts.values():
        for p in f["files"]:
            pp = Path(p)
            if pp.name.lower() == key or pp.stem.lower() == key:
                return pp
    # fonts installed after the cache was built
    fonts = get_fonts(refresh=True)
    hit = fonts.get(key)
    if hit:
        return Path(hit["path"])
    # substitutes for fonts that do not exist on this machine (e.g. Windows fonts on a Linux
    # build server): STEP_TEACHER_FONT_ALIASES="Ink Free=Kalam;Segoe UI Symbol=Noto Sans Symbols 2"
    alias = font_aliases().get(key)
    if alias and alias.lower() != key:
        hit = fonts.get(alias.lower())
        return Path(hit["path"]) if hit else None
    return None


def font_aliases() -> dict[str, str]:
    """{missing family (lower case): substitute family} from STEP_TEACHER_FONT_ALIASES."""
    out: dict[str, str] = {}
    for item in (config.settings.font_aliases or "").split(";"):
        name, sep, sub = item.partition("=")
        if sep and name.strip() and sub.strip():
            out[name.strip().lower()] = sub.strip()
    return out


def media_type(path: Path) -> str:
    return "font/otf" if path.suffix.lower() == ".otf" else "font/ttf"
