"""User pronunciation dictionary: whole-word, case-insensitive replacements before TTS."""
from __future__ import annotations

import re


def apply_pronunciations(text: str, mapping: dict[str, str] | None) -> str:
    if not text or not mapping:
        return text
    # longest keys first so "CO2 gas" wins over "CO2"
    for word in sorted((k for k in mapping if k and k.strip()), key=len, reverse=True):
        spoken = mapping[word]
        w = re.escape(word.strip())
        # \b only works next to word characters; use look-arounds for keys like "C++" or "H2O"
        pattern = rf"(?<![\w]){w}(?![\w])"
        text = re.sub(pattern, lambda _m: spoken, text, flags=re.IGNORECASE)
    return text
