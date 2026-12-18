"""Prompt builders for *external* AIs (ChatGPT, Claude, Gemini, ...).

Step Teacher never calls an AI itself: the user copies these prompts into any AI
chat and pastes the JSON reply back into the app (see normalize.validate).
"""
from __future__ import annotations

import json

from .schema import DEFAULT_PALETTE

PERSONA = """You are an expert, patient teacher who makes blackboard-style teaching videos, like "The Organic Chemistry Tutor" on YouTube: a black board, colourful handwriting appearing step by step, and a calm voice explaining every step as it is written."""

TEACHING_RULES = """TEACHING RULES (follow all of them):
1. Assume a complete beginner. Never assume prior knowledge that has not been explained.
2. Use simple, friendly, everyday language. Short sentences.
3. Never skip steps - not even "obvious" arithmetic. Every line on the board follows from the previous one.
4. Explain WHY each operation is done, not only what is done ("we subtract 4 from both sides because we want x by itself").
5. Introduce terminology gradually: define each new word (in purple) the first time it is used, then use it consistently.
6. Break the lesson into small scenes, each with one clear idea.
7. Never reveal the final answer before explaining how to get it.
8. Be correct: double-check every calculation, unit, formula and fact.
9. Narrate before or while each operation happens - the voice describes exactly what is being written at that moment.
10. End with a short summary and a verification/check of the answer (e.g. substitute the answer back in).
11. Maths must LOOK like maths. Powers, roots, fractions, subscripts and scientific notation always go in an "equation" event (LaTeX), never in a "write" or "text" event: a viewer must never see a caret or a typed formula. Write 8^{\\frac{2}{3}}, x^{2}, 10^{-9}, \\sqrt{9} in an equation, NOT "8^(2/3)", "x^2", "10^-9", "sqrt(9)" in a write. For a sentence that contains maths, use an equation with \\text{...} around the words."""

COLOUR_RULES = """COLOURS (use the palette names, they carry meaning):
- "white": normal writing
- "yellow": important information, the key step, the thing to look at
- "green": correct answers, final results, checks that work
- "blue": explanations, side notes and variables
- "red": errors, warnings, common mistakes, things being cancelled/removed
- "purple": definitions and special concepts
(also available: orange, pink, cyan, gray, or any hex colour like "#FF8800")"""

EVENT_REFERENCE = """SCRIPT FORMAT
{
  "title": "...", "topic": "...", "description": "one or two sentences",
  "scenes": [ { "id": "scene_1", "title": "...", "events": [ EVENT, EVENT, ... ] } ]
}
Every event has a unique "id" (unique across the WHOLE script) and a "type". Common optional fields for every event:
  "position": {"x": 160, "y": 140}   top-left corner on the board (pixels)
  "color": palette name or hex          "narration": "what the teacher says during this step"
  "duration": seconds of animation (optional - computed from the text length when omitted)
  "sync": "after" (default: start after the previous step finished) | "with" (start together with the previous event, or with dependsOn[0]) | "manual"
  "dependsOn": ["event_id"]   "gap": pause in seconds before the event (default 0.25)
  "fitToNarration": true -> stretch the animation to the narration length
  "exitAt": scene time (s) at which the object disappears

EVENT TYPES
- write: handwritten text, written stroke by stroke. {"type":"write","content":"2x + 4 = 6","fontSize":72}
    or coloured pieces: "segments":[{"text":"2x","color":"blue"},{"text":" + 4","color":"yellow"},{"text":" = 6"}]
    (the segments concatenated are the content). Optional: font, fontSize (default 72), align, lineHeight.
- equation: LaTeX maths (KaTeX), revealed part by part. {"type":"equation","latex":"\\\\frac{2x}{2} = \\\\frac{2}{2}","fontSize":64}
    or coloured parts: "parts":[{"latex":"x^2","color":"yellow"},{"latex":"- 4"}]. Remember to escape backslashes in JSON ("\\\\frac").
- text: typeset text (titles, labels, code). {"type":"text","content":"Newton's Second Law","fontSize":64,"bold":true,
    "animation":"fade"|"typewriter"|"handwriting"|"wipe"|"none", "font":"Consolas" (for code), "maxWidth":1600}
- highlight: translucent marker over another event. {"type":"highlight","target":"eq1#1","color":"yellow"}  (or "box":{"x","y","width","height"})
- underline: {"type":"underline","target":"title","style":"straight"|"wavy"|"double","color":"yellow"}
- circle: hand-drawn ellipse around a target. {"type":"circle","target":"answer","color":"green"}  (or "position" + "radius")
- arrow: {"type":"arrow","from":{"x":570,"y":520},"to":{"x":870,"y":520},"label":"F = 20 N","labelColor":"yellow","curve":0,"dashed":false,"doubleHead":false}
    Use arrows for vectors/forces (with a label) and for pointing at things.
- line: {"type":"line","from":{"x":..,"y":..},"to":{"x":..,"y":..},"dashed":false}
- rectangle: {"type":"rectangle","position":{"x":300,"y":420},"size":{"width":260,"height":200},"fill":null,"cornerRadius":8}
- freehand: {"type":"freehand","points":[{"x":..,"y":..},...],"closed":false}  (absolute coordinates)
- image: {"type":"image","src":"https://upload.wikimedia.org/...","size":{"width":500,"height":400},"credit":"Author, CC BY-SA 4.0"}
- graph: position = top-left of the plot, "size":{"width":800,"height":600}
    kind "cartesian": "xRange":[-5,5],"yRange":[-6,8],"gridStep":1,"xLabel":"x","yLabel":"y",
       "functions":[{"expr":"x^2 - 4","color":"yellow","label":"y = x^2 - 4","domain":[-3,3]}],
       "points":[{"x":0,"y":-4,"label":"vertex","color":"green"}],
       "series":[{"points":[[0,0],[1,2],[2,4]],"color":"blue","label":"data","dashed":false}],
       "shade":[{"expr":"x^2 - 4","expr2":"0","from":-2,"to":2,"color":"blue","alpha":0.25}],
       "lines":[{"x":0,"label":"asymptote / axis","dashed":true}] (x = vertical line, y = horizontal line)
    kind "bar": "bars":[{"label":"Mon","value":3,"color":"blue"}], "yRange":[0,10]
    kind "numberline": "xRange":[-5,5], "points":[{"x":-2,"y":0,"label":"-2"}]
    Function expressions use x with + - * / ^ sqrt() sin() cos() tan() log() ln() exp() abs() pi e  (write 2*x, not 2x).
- diagram: nodes are placed relative to the event position.
    kind "flowchart": "nodes":[{"id":"start","label":"Start","x":0,"y":0,"shape":"ellipse"|"box"|"circle"|"none","width":200,"height":80,"color":"yellow"}],
       "edges":[{"from":"start","to":"step1","style":"arrow"|"line"|"dashed","label":"yes"}]
    kind "molecule": atoms as "shape":"atom" nodes (label = element symbol), bonds as edges with
       "style":"single"|"double"|"triple"|"wedge"|"hash". Space bonded atoms ~150-260 px apart.
- erase: rub out earlier events. {"type":"erase","targets":["note1","note2"],"style":"wipe"|"fade"}
- transition: clear the whole board (everything written so far in this scene). {"type":"transition","style":"clear"|"fade"}
- move / scale / fade: animate earlier events. {"type":"move","targets":["eq1"],"to":{"x":..,"y":..}} or "by":{"x":0,"y":-100};
    {"type":"scale","targets":["ans"],"to":1.3}; {"type":"fade","targets":["old"],"to":0.3}
- narration: voice only, nothing drawn. {"type":"narration","narration":"..."}
- pause: silent wait. {"type":"pause","duration":1}
- group: {"type":"group","position":{..},"children":[EVENT,...]} children positioned/timed relative to the group.

EFFECTS (optional, any event): "effects": [EFFECT, ...] - a stack of animation presets that can run at the same time.
  EFFECT = {"type": NAME, "duration": 0.6, "delay": 0, "easing": "easeOut", "intensity": 1, "repeat": 0, "color": "yellow",
            "direction": "left"|"right"|"up"|"down", "distance": 200, "trigger": "start"|"afterDraw"|"narration"|"time"|"exit", "at": 3.5}
  A plain name also works: "effects": ["fadeIn", "glowPulse"].
  entrance (when it appears; runs together with the handwriting): fadeIn zoomIn slideIn popIn bounceIn rotateIn flipIn dropIn
      elasticIn blurReveal maskReveal wipeIn stretchIn splitReveal glowReveal glitchIn typewriter handwriting strokeDraw
  emphasis (after it is drawn, to draw attention; "repeat": -1 = until it leaves): glowPulse pulse bounce blink shake wiggle flash
      spotlight magnify colorChange neonGlow breathingGlow scaleEmphasis focusBlur lightSweep ripple floating jello
      circleEmphasis underlineEmphasis neonOutline chromaticAberration energyTrace
  motion: move (with "to":{"x","y"} or direction+distance) followPath ("path":[{x,y},...]) orbit circularMotion pendulum wave
      spring randomShake followElement/magnetic ("target":"id") rotate3d perspectiveTilt flip3d motionTrail
  exit (how it leaves, played when it is erased/cleared or at "exitAt"): fadeOut zoomOut slideOut shrink rotateOut flipOut blurOut
      dissolve wipeOut glitchOut scatter explode chalkErase swipeErase burnAway disintegrate
  Use effects sparingly and with purpose, like a teacher would: glowPulse or circleEmphasis on the key result, spotlight on the
  final answer, chalkErase when rubbing things out, pendulum/orbit/move for physics motion. The default handwriting is already
  the main animation - do not add effects to every line.

TARGETS: "target"/"targets" refer to event ids. "eq1#1" means segment 1 of write event eq1 (or part 1 of an equation),
counting from 0. Give the things you want to highlight their own segment/part so they can be targeted precisely."""

LAYOUT_RULES = """BOARD LAYOUT (canvas {w}x{h} pixels, origin top-left):
- Keep everything inside the safe area: x from 120 to {xr}, y from 80 to {yb}.
- Write like a teacher on a blackboard: top to bottom, left aligned at x = 160, first line at y = 140.
- Line spacing about 110 px for fontSize 72 (about 1.5 x fontSize); equations with fractions need ~140 px.
- Side notes (why we do a step) go to the right, e.g. x = 1000-1100, in blue and a smaller fontSize (52-56).
- At most about 7 lines per board. When the board is full, add a "transition" event to clear it and start again at the top
  (each new scene also starts with a clean board).
- Estimate widths: a handwritten character is about 0.5 x fontSize wide. Keep lines shorter than ~1600 px."""

NARRATION_RULES = """NARRATION:
- Put the spoken explanation in the "narration" field of the event it describes (one or two sentences per event).
- Write it exactly as a teacher would say it aloud, naturally and warmly.
- Write maths in words: "two x plus four equals six", "x squared", "the square root of four", "four metres per second squared".
- The narration describes what is being written at that moment; use a "narration" event for talk without writing.
- Do not read symbols literally ("open bracket"); speak the meaning."""


def _worked_example() -> dict:
    return {
        "title": "Solving 2x + 4 = 6",
        "topic": "Linear equations",
        "description": "Solve 2x + 4 = 6 step by step and check the answer.",
        "scenes": [
            {
                "id": "scene_1",
                "title": "Undo the + 4",
                "events": [
                    {"id": "eq1", "type": "write", "position": {"x": 160, "y": 140},
                     "segments": [{"text": "2x", "color": "blue"}, {"text": " + 4", "color": "yellow"}, {"text": " = 6"}],
                     "narration": "Here is our equation: two x plus four equals six. Our goal is to get x by itself."},
                    {"id": "hl1", "type": "highlight", "target": "eq1#1", "color": "yellow",
                     "narration": "The plus four is in the way, so let's remove it."},
                    {"id": "why1", "type": "write", "position": {"x": 1000, "y": 150}, "fontSize": 52, "color": "blue",
                     "content": "opposite of +4 is -4", "effects": ["chalkErase"],
                     "narration": "The opposite of adding four is subtracting four."},
                    {"id": "eq2", "type": "write", "position": {"x": 160, "y": 250},
                     "segments": [{"text": "2x + 4"}, {"text": " - 4", "color": "red"}, {"text": " = 6"}, {"text": " - 4", "color": "red"}],
                     "narration": "We subtract four from the left side, and to keep the equation balanced we subtract four from the right side too."},
                    {"id": "c1", "type": "circle", "target": "eq2#1", "color": "red",
                     "narration": "Plus four minus four is zero, so they cancel."},
                    {"id": "eq3", "type": "write", "position": {"x": 160, "y": 360},
                     "segments": [{"text": "2x", "color": "blue"}, {"text": " = 2"}],
                     "narration": "Six minus four is two, so two x equals two."},
                    {"id": "er1", "type": "erase", "targets": ["why1"], "style": "wipe",
                     "narration": "We don't need the side note anymore."},
                ],
            },
            {
                "id": "scene_2",
                "title": "Divide and check",
                "events": [
                    {"id": "eq4", "type": "equation", "position": {"x": 160, "y": 140},
                     "parts": [{"latex": "\\frac{2x}{2}", "color": "blue"}, {"latex": "="}, {"latex": "\\frac{2}{2}"}],
                     "narration": "Two x means two times x, so we divide both sides by two."},
                    {"id": "ans", "type": "write", "position": {"x": 160, "y": 320}, "color": "green", "fontSize": 90,
                     "content": "x = 1", "narration": "Two divided by two is one. So x equals one."},
                    {"id": "c2", "type": "circle", "target": "ans", "color": "green",
                     "effects": [{"type": "glowPulse", "color": "green", "repeat": 1}]},
                    {"id": "clear1", "type": "transition", "style": "clear",
                     "narration": "Now let's check our answer."},
                    {"id": "chk1", "type": "write", "position": {"x": 160, "y": 140}, "color": "purple",
                     "content": "Check: 2(1) + 4 = 6",
                     "narration": "We put x equals one back into the original equation: two times one plus four."},
                    {"id": "chk2", "type": "write", "position": {"x": 160, "y": 250},
                     "segments": [{"text": "2 + 4 = 6"}, {"text": "  ✓", "color": "green"}],
                     "narration": "Two plus four is six. Six equals six, so our answer is correct!"},
                    {"id": "sum", "type": "narration",
                     "narration": "To summarise: subtract four from both sides, then divide both sides by two. x equals one."},
                ],
            },
        ],
    }


WORKED_EXAMPLE = _worked_example()


def _aspect_canvas(aspect: str | None) -> tuple[int, int]:
    a = (aspect or "16:9").strip()
    if a in ("9:16", "portrait", "vertical", "shorts"):
        return 1080, 1920
    if a in ("1:1", "square"):
        return 1080, 1080
    if a in ("4:3",):
        return 1440, 1080
    return 1920, 1080


def lesson_prompt(topic: str, level: str | None = None, sceneCount: int | None = None,
                  notes: str | None = None, aspect: str | None = None) -> str:
    topic = (topic or "").strip() or "a topic of your choice"
    w, h = _aspect_canvas(aspect)
    level_txt = (level or "complete beginner").strip()
    scenes_txt = f"about {int(sceneCount)} scenes" if sceneCount else "as many small scenes as needed (usually 4-8)"
    layout = LAYOUT_RULES.format(w=w, h=h, xr=w - 120, yb=h - 100)
    parts = [
        PERSONA,
        f"TASK: Write a complete blackboard teaching video script about: {topic}\n"
        f"Audience level: {level_txt}. Length: {scenes_txt}.",
    ]
    if notes and notes.strip():
        parts.append("EXTRA INSTRUCTIONS FROM THE TEACHER:\n" + notes.strip())
    parts += [
        TEACHING_RULES,
        COLOUR_RULES,
        EVENT_REFERENCE,
        layout + ("" if (w, h) == (1920, 1080) else f'\nSet "canvas": {{"width": {w}, "height": {h}}} at the top level.'),
        NARRATION_RULES,
        "IMAGES: only use an image when it really helps. Use a direct image URL (prefer https://upload.wikimedia.org/...) "
        "that you are confident exists, and put the author/licence in \"credit\". If unsure, draw a diagram instead.",
        "FULL WORKED EXAMPLE (style and format to imitate - your lesson will be longer and about the topic above):\n"
        + json.dumps(WORKED_EXAMPLE, indent=1, ensure_ascii=False),
        "OUTPUT: Respond with ONLY the JSON object for the whole script - no explanations, no markdown, "
        "no comments before or after it. It must be valid JSON (double quotes, no trailing commas, escaped backslashes in LaTeX).",
    ]
    return "\n\n".join(parts)


SHORTS_LAYOUT_RULES = """PORTRAIT SHORT LAYOUT (canvas 1080x1920 pixels, phone screen, origin top-left):
- SAFE AREA: x from 70 to 930, y from 300 to 1280. Never put anything outside it: the top 300 px hold the
  "full lesson" ribbon, the strip below y = 1280 holds the Like & Subscribe card at the end, YouTube's title and
  buttons cover the bottom ~450 px, and its like/comment buttons cover the right ~150 px.
- BIG, BOLD writing that fills the phone screen:
  * write events: "fontSize" 100-130 and "strokeWidth" 4 (thick, bold handwriting); side remarks fontSize 80, strokeWidth 3.
  * text events (hook, headings): "bold": true, "fontSize" 100-130, "animation": "none" with an entrance effect like popIn.
  * equation events: "fontSize" 96-120.
- A handwritten character is about 0.5 x fontSize wide, so a line can hold only about 14 characters at fontSize 110
  (860 px / 55 px). Break long ideas into several short lines; never write long sentences on the board.
- Left aligned at x = 90, first line at y = 320, line spacing about 1.5 x fontSize (165 px at 110).
- At most 6 lines per board (the last line must end above y = 1280); then add a "transition" event to clear the board.
- No side notes to the right: put each remark on its own line below, in blue.
- Graphs/diagrams: at most 860 px wide, inside the safe area."""

SHORT_ANGLES = [
    ("one idea, fully explained",
     "Pick the single most useful idea of the lesson and TEACH it properly, like a mini-lesson: what it is, WHY it "
     "works (show the reason on the board, not just the rule), then one worked example from start to finish. "
     "By the end the viewer can do it on their own."),
    ("one exam question, solved",
     "Take one typical exam-style question from the lesson and solve it completely, step by step, saying why each "
     "step is done. Then show the one mistake students usually make on this question and why it is wrong. "
     "Circle the final answer in green with a glowPulse."),
]


def shorts_prompt(main_script: dict, angle: str, angle_how: str, level: str | None = None,
                  notes: str | None = None, made: list[str] | None = None) -> str:
    """Prompt for one vertical YouTube Short cut from a finished lesson (same JSON script format)."""
    outline = []
    for i, sc in enumerate(main_script.get("scenes") or []):
        said = []
        for ev in sc.get("events") or []:
            n = ev.get("narration")
            t = n.get("text") if isinstance(n, dict) else n
            if t:
                said.append(t)
        outline.append(f"Scene {i + 1}: {sc.get('title', '')}\n  " + " ".join(said)[:1200])
    parts = [
        PERSONA,
        "TASK: Write the script of ONE vertical YouTube Short (portrait 9:16, 50-75 seconds): a complete mini-lesson "
        f'taken from the full lesson "{main_script.get("title", "")}". It teaches one thing well, on its own; the '
        "rest of the lesson stays in the full video.\n"
        f"Angle of this Short: {angle}. {angle_how}\n"
        f"Audience level: {(level or 'beginner').strip()}.",
        "THE FULL LESSON (what the teacher says in each scene):\n" + "\n".join(outline),
    ]
    if made:
        parts.append(
            "SHORTS ALREADY MADE FROM THIS LESSON (do NOT repeat them): \n" + "\n".join(f"- {m}" for m in made)
            + "\nThis Short must teach a DIFFERENT idea or a different part of the lesson, with a different example "
            "and a clearly different title. Viewers who saw the other Short must learn something new here.")
    if notes and notes.strip():
        parts.append("EXTRA INSTRUCTIONS FROM THE TEACHER:\n" + notes.strip())
    parts += [
        "SHORTS RULES (follow all of them):\n"
        "1. This is a MINI-LESSON, NOT AN ADVERT. Spend the whole Short teaching. Do not mention the channel, the app "
        "or the full lesson anywhere except the very last event, and never tease (no 'find out in the full video'): "
        "give the viewer something real they can use today. Viewers who learn something go looking for more.\n"
        "2. 1 or 2 scenes, about 8-14 events. The narration of the whole Short is 130-180 words (50-75 seconds). "
        "Never longer than 200 words.\n"
        "3. The first event asks the question a student really has (e.g. 'Why is 9 to the power one half equal to 3?'), "
        "big and yellow with a popIn effect. It is honest, not clickbait, and the Short fully answers it.\n"
        "4. Teach like the full lesson: explain WHY before HOW, define any new word, never skip a step that is shown, "
        "double-check every number.\n"
        "5. Make it easy to watch: colour with meaning, highlight and circle the important parts, popIn on key lines, "
        "glowPulse or circleEmphasis on the result. Something new should appear every 3-5 seconds.\n"
        "6. Maths must look like maths: every power, root or fraction is an equation event (LaTeX, fontSize 110-140 "
        "for the question), never typed in a write or text event as 8^(2/3), x^2 or sqrt(9).\n"
        "7. Finish with a practice question on the board for the viewer to try ('Try this: ... Answer in the comments!'). "
        "Then the last event is a narration event of at most 15 words that gives a reason to follow, e.g. \"Full "
        "lesson on Step Teacher. Follow for a new lesson every day.\"\n"
        '8. "title": says what the viewer will learn, max 60 characters, with the key term (no hashtags, no clickbait). '
        'Most viewers are US students: when it fits, start with the course they search for, e.g. "Discrete Math:", '
        '"AP Physics:", "AP Chem:", "Calc 1:", "SAT Math:". '
        '"description": 1-2 sentences saying what the Short teaches.',
        COLOUR_RULES,
        EVENT_REFERENCE,
        SHORTS_LAYOUT_RULES + '\nSet "canvas": {"width": 1080, "height": 1920} at the top level.',
        NARRATION_RULES,
        "Do not use images.",
        "OUTPUT: Respond with ONLY the JSON object for the whole script - no explanations, no markdown, "
        "no comments before or after it. It must be valid JSON (double quotes, no trailing commas, escaped backslashes in LaTeX).",
    ]
    return "\n\n".join(parts)


def layout_rules_for(w: int, h: int) -> str:
    """Board layout rules for a canvas: the Shorts rules for portrait, the blackboard rules otherwise."""
    if h > w:
        return SHORTS_LAYOUT_RULES
    return LAYOUT_RULES.format(w=w, h=h, xr=w - 120, yb=h - 100)


def _compact(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def _strip_runtime(script: dict) -> dict:
    """Remove computed/runtime fields so prompts stay short."""
    drop_ev = {"start", "audio", "audioDuration", "sourceHash", "imported", "origin", "edited", "locked", "layer",
               "opacity", "rotation", "scale", "gap", "sync", "fitToNarration"}

    def clean_ev(ev: dict) -> dict:
        out = {}
        for k, v in ev.items():
            if k in drop_ev and not (k == "scale" and ev.get("type") == "scale"):
                continue
            if k == "narration" and isinstance(v, dict):
                v = v.get("text", "")
            if k == "children" and isinstance(v, list):
                v = [clean_ev(c) for c in v]
            out[k] = v
        return out

    s = {k: v for k, v in script.items() if k in ("title", "topic", "description", "canvas")}
    s["scenes"] = [
        {"id": sc.get("id"), "title": sc.get("title", ""), "events": [clean_ev(e) for e in sc.get("events") or []]}
        for sc in script.get("scenes") or []
    ]
    return s


def scene_prompt(script: dict, sceneId: str, instruction: str) -> str:
    compact = _strip_runtime(script)
    scene = next((sc for sc in compact["scenes"] if sc["id"] == sceneId), None)
    if scene is None:
        raise KeyError(f"scene {sceneId!r} not found")
    others = [{"id": sc["id"], "title": sc["title"]} for sc in compact["scenes"] if sc["id"] != sceneId]
    other_ids = sorted({e["id"] for sc in compact["scenes"] if sc["id"] != sceneId for e in sc["events"]})
    canvas = script.get("canvas") or {}
    w, h = int(canvas.get("width", 1920)), int(canvas.get("height", 1080))
    return "\n\n".join(
        [
            PERSONA,
            f'TASK: Rewrite ONE scene (id "{sceneId}") of the lesson "{script.get("title", "")}".\n'
            f"INSTRUCTION: {(instruction or 'Improve this scene.').strip()}",
            "RULES FOR THIS EDIT:\n"
            "- Return the scene as ONE JSON object: {\"id\": \"" + sceneId + "\", \"title\": \"...\", \"events\": [...]}.\n"
            "- Keep the \"id\" of every event you do not change, so the teacher's manual edits stay linked.\n"
            "- New events need new ids that are not used anywhere else in the lesson"
            + (f" (already used elsewhere: {', '.join(other_ids[:80])})." if other_ids else ".")
            + "\n- Only change what the instruction asks for; keep the style consistent with the rest of the lesson.",
            TEACHING_RULES,
            COLOUR_RULES,
            EVENT_REFERENCE,
            layout_rules_for(w, h),
            NARRATION_RULES,
            "OTHER SCENES (context only, do not return them): " + _compact(others),
            "CURRENT SCENE:\n" + json.dumps(scene, indent=1, ensure_ascii=False),
            "OUTPUT: Respond with ONLY the JSON object of the scene - no explanations, no markdown.",
        ]
    )


def fix_prompt(text: str, errors: list) -> str:
    lines = []
    for e in errors or []:
        if isinstance(e, dict):
            lines.append(f"- {e.get('path', '?')}: {e.get('message', '')}")
        else:
            lines.append(f"- {e}")
    return "\n\n".join(
        [
            "The following JSON is a lesson script for a blackboard teaching-video app, but it failed validation.",
            "ERRORS:\n" + ("\n".join(lines) if lines else "- (no details)"),
            "Fix ONLY these problems. Keep all content, ids, narration and layout the same otherwise. "
            "Paths like scenes[0].events[2].fontSize count from 0.",
            "Reminder of the format:\n" + EVENT_REFERENCE,
            "JSON TO FIX:\n" + (text or "").strip(),
            "OUTPUT: Respond with ONLY the corrected JSON - no explanations, no markdown.",
        ]
    )


def youtube_prompt(script: dict) -> str:
    outline = []
    for i, sc in enumerate(script.get("scenes") or []):
        said = []
        for ev in sc.get("events") or []:
            n = ev.get("narration")
            t = n.get("text") if isinstance(n, dict) else n
            if t:
                said.append(t)
        outline.append(f"Scene {i + 1}: {sc.get('title', '')}\n  " + " ".join(said)[:900])
    return "\n\n".join(
        [
            "You are a YouTube growth expert for educational channels (like The Organic Chemistry Tutor).",
            f'Here is the narration of a teaching video titled "{script.get("title", "")}"'
            + (f' about "{script.get("topic")}"' if script.get("topic") else "") + ":",
            "\n".join(outline),
            "Write:\n"
            "1. Five clear, searchable video titles (max 70 characters, no clickbait, include the key term).\n"
            "2. A video description: a 2-3 sentence summary of what the viewer will learn, then a bullet list of the key steps, "
            "then 3-5 relevant hashtags.\n"
            "3. 15 tags (comma separated) that students would actually search for.\n"
            "4. A short pinned comment inviting questions.\n"
            "Use plain text (no markdown headers).",
        ]
    )
