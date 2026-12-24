"""Topic illustration for thumbnails: Gemini draws the lesson's key object as an SVG (a vernier
caliper, a truth table, a flask set-up, a graph...), which the "Thumbnail" composition shows instead
of the generic subject art (studio/src/video/thumbArt.tsx). Any failure returns None: the
thumbnail then falls back to the subject art."""
from __future__ import annotations

import re
from pathlib import Path
import xml.etree.ElementTree as ET
from typing import Callable

SVG_NS = "http://www.w3.org/2000/svg"
XLINK_NS = "http://www.w3.org/1999/xlink"
ET.register_namespace("", SVG_NS)
ET.register_namespace("xlink", XLINK_NS)

MAX_BYTES = 80_000
ALLOWED = {
    "svg", "g", "defs", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan",
    "linearGradient", "radialGradient", "stop", "filter", "feGaussianBlur", "feOffset", "feMerge", "feMergeNode",
    "feDropShadow", "feFlood", "feComposite", "feBlend", "feColorMatrix", "clipPath", "mask", "pattern", "use", "title",
}

ART_PROMPT = """You are an illustrator for YouTube education thumbnails.

Draw ONE eye-catching illustration of the key object or idea of this lesson, as a single SVG.
Lesson title: {title}
Topic: {topic}
What it covers: {description}

What to draw: the concrete thing a student pictures for this exact topic, e.g. a vernier caliper
measuring a ball for "reading vernier calipers", a prism splitting light into a rainbow for
"dispersion", a number line with a jump for "negative numbers", a balance scale with x blocks for
"solving equations", a 3x3 truth table with T/F cells for "truth tables", a separating funnel for
"separation of mixtures". Make it recognisable at a glance and specific to THIS lesson, not a generic
symbol of the subject.

Style: bold, colourful, glossy pseudo-3D (linear/radial gradients, highlights, soft shading, a darker
side face for depth), thick clean shapes, readable when shown 250 px wide. Bright saturated colours
that pop on a dark green, purple or navy background. Transparent background (no full-size background
rectangle). At most a few short labels (numbers, symbols, 1-3 letters); no sentences, no title text.

Technical rules:
- <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"> ... </svg>, everything inside 0..400.
- Only these elements: g, defs, path, rect, circle, ellipse, line, polyline, polygon, text, tspan,
  linearGradient, radialGradient, stop, filter (feGaussianBlur, feOffset, feMerge, feDropShadow),
  clipPath, use. No <image>, <style>, <script>, <foreignObject>, CSS classes, animation or external links.
- Give every gradient/filter a unique id starting with "ta-".
- At most 60 KB.

Here is an example of the quality and style wanted (for a lesson on reading vernier calipers: a
glossy caliper with real scales measuring a ball, and a magnifier showing the reading). Draw a NEW
illustration for THIS lesson in the same style, as detailed and as specific to the topic:
@@EXAMPLE@@

Answer with the SVG only (no Markdown fence, no explanation)."""

EXAMPLE = Path(__file__).with_name("thumbart_example.svg")


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def sanitize_svg(text: str) -> str | None:
    """The first <svg> in ``text`` reduced to safe, static drawing elements; None if unusable."""
    m = re.search(r"<svg\b.*?</svg>", text or "", re.S | re.I)
    if not m:
        return None
    raw = m.group(0)
    if len(raw.encode("utf-8")) > MAX_BYTES or re.search(r"<!(DOCTYPE|ENTITY)", raw, re.I):
        return None
    if "xmlns=" not in raw[:300]:
        raw = raw.replace("<svg", f'<svg xmlns="{SVG_NS}"', 1)
    if "xlink:" in raw and "xmlns:xlink" not in raw[:400]:
        raw = raw.replace("<svg", f'<svg xmlns:xlink="{XLINK_NS}"', 1)
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        return None
    if _local(root.tag) != "svg":
        return None

    def clean(el: ET.Element) -> None:
        for child in list(el):
            if _local(child.tag) not in ALLOWED:
                el.remove(child)
            else:
                clean(child)
        for k in list(el.attrib):
            name = _local(k).lower()
            v = el.attrib[k]
            low = v.replace(" ", "").lower()
            if (name.startswith("on") or name in ("style", "class") and ("url(" in low and "url(#" not in low)
                    or "javascript:" in low or "expression(" in low
                    or name == "href" and not v.startswith("#")
                    or "url(" in low and not re.fullmatch(r"(.*url\(#[\w.-]+\).*)", low)):
                del el.attrib[k]

    clean(root)
    if not any(_local(e.tag) in ("path", "rect", "circle", "ellipse", "polygon", "line", "polyline") for e in root.iter()):
        return None
    root.attrib.setdefault("viewBox", "0 0 400 400")
    return ET.tostring(root, encoding="unicode")


def make_art(script: dict, *, log: Callable[[str], None] = print, attempts: int = 2) -> str | None:
    """Ask Gemini for the lesson's topic illustration (sanitised SVG), or None."""
    from . import gemini

    example = EXAMPLE.read_text(encoding="utf-8") if EXAMPLE.exists() else ""
    prompt = (ART_PROMPT.replace("{title}", script.get("title") or "").replace("{topic}", script.get("topic") or "")
              .replace("{description}", (script.get("description") or "")[:600]).replace("@@EXAMPLE@@", example))
    for attempt in range(1, attempts + 1):
        try:
            text, _ = gemini.generate(prompt, json_mode=False, temperature=0.8, max_output_tokens=32768,
                                      attempts=4, log=log)
        except Exception as exc:  # noqa: BLE001 - the thumbnail falls back to the subject art
            log(f"Thumbnail art: Gemini failed: {exc}")
            return None
        svg = sanitize_svg(text)
        if svg:
            return svg
        log(f"Thumbnail art: answer {attempt} was not a usable SVG")
    return None
