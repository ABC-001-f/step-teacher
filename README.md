# Step Teacher

A desktop studio for making blackboard teaching videos in the style of *The Organic Chemistry
Tutor*. It gives you a black board with colourful handwriting written stroke by stroke and
equations that build up part by part. Diagrams, graphs and molecules are drawn as you watch,
and a natural voice explains every step in sync with the writing. The output is an MP4 ready
for YouTube.

No AI API key is needed. The app writes a prompt for you to paste into ChatGPT, Claude,
Gemini or any other AI. You paste the AI's reply back, and the app validates it and turns it
into an editable timeline.

## Start it

Double-click **`Step Teacher.bat`**. It does the following:

1. Builds the editor the first time it runs.
2. Starts the backend.
3. Opens the studio in its own window.

You can also run it from PowerShell:

```powershell
.\start.ps1            # normal use
.\start.ps1 -Dev       # development: backend + Vite hot reload on http://localhost:5173
.\start.ps1 -Rebuild   # rebuild the editor after changing studio/src
```

## Making a lesson

1. **Create a project.** Start from a template (linear equation, Newton's 2nd law, chemical
   bonding, graphing a quadratic, Python for-loop) or a blank board.
2. **AI Script Generator** (left sidebar):
   1. Type the topic, e.g. *Solve 2x + 4 = 6*, and click **Copy prompt**.
   2. Paste the prompt into any AI.
   3. Paste the AI's JSON reply back.
   4. Click **Validate**, then **Import**.

   If the reply has mistakes, **Copy fix-up prompt** gives the AI the exact errors to fix.
   You can also skip JSON and paste plain steps:
   ```
   # Undo the + 4
   [yellow] 2x + 4 = 6 || We are given two x plus four equals six.
   $2x = 6 - 4$ || Subtract four from both sides.
   ---
   ```
   In this format, a line starting with `#` is a scene title, the text before `||` is written
   on the board and the text after it is spoken. `$...$` is LaTeX, `[colour]` sets the
   colour, and `---` clears the board.
3. **Edit.** You can make these changes:
   - On the canvas, drag things, double-click text to edit it, or draw with the pen.
   - On the timeline, move or resize events.
   - In the inspector, change any property.
   - Add an **effect stack** to any element. There are 72 presets: entrance, emphasis,
     motion and exit effects such as chalk erase, glow pulse, spotlight and orbit.
   - To rework a single scene with AI, copy a scene prompt with your instruction (e.g.
     *"explain this step more simply"*) and paste the reply. Only that scene changes, and
     your hand edits are kept.
4. **Narration** (Audio & Narration panel): **Generate all narration**.
   - It uses free Microsoft Edge neural voices (online) or Windows voices (offline).
   - Each step gets its own audio clip. The timeline adjusts to the real clip lengths, so the
     writing always matches the voice.
   - You can regenerate single sentences, upload your own recordings, and fix
     pronunciations.
5. **Images:** upload from your PC, paste an online image URL (it is downloaded into the
   project), or search Wikimedia Commons.
6. **Render** to MP4 at 1920x1080, 1280x720, 1080x1920 (Shorts) or 1080x1080, at 30 or 60 fps.
   The **YouTube** panel gives you:
   - title ideas, a description and chapter timestamps;
   - tags and SRT subtitles;
   - a thumbnail.

Projects are saved automatically, with version history and crash recovery, in `projects/`.

## Autopilot on GitHub (optional)

A GitHub Actions workflow can make videos without you:

1. Gemini picks a topic and writes the script.
2. The workflow adds narration and renders the MP4.
3. You get an e-mail when the run succeeds or fails.

This is the only part of Step Teacher that uses an AI API key. The studio itself still uses
the copy-and-paste workflow. For setup, see [automation/README.md](automation/README.md).

Every video gets a **Like & Subscribe** animation at the bottom centre. It appears every
3 minutes. A video shorter than 3 minutes shows it in the middle and at the end.

## Layout

| folder | what |
|---|---|
| `backend/` | Python FastAPI app: projects, validation, prompts, narration, images, rendering, YouTube tools ([backend/README.md](backend/README.md)) |
| `studio/src/editor/` | React editor (canvas, timeline, inspector, panels) |
| `studio/src/video/` | Remotion video engine: handwriting, equations, shapes, graphs, diagrams, effects |
| `studio/src/shared/` | Script types, timing and effects contract shared by editor and video |
| `studio/render/` | `render.mjs` (MP4/PNG renderer used by the backend), `test-render.mjs` |
| `automation/`, `.github/workflows/` | GitHub autopilot: Gemini script, narration, render and e-mail ([automation/README.md](automation/README.md)) |
| `ARCHITECTURE.md` | Full architecture, JSON contract and REST API |

## Requirements

- Python 3.12 or newer and Node 20 or newer.
- Dependencies install automatically on first start: `backend/requirements.txt` into `.venv`,
  and `studio/package.json` from your npm cache where possible.
- FFmpeg and the headless Chrome used for rendering come with Remotion. No system FFmpeg is
  needed.

## Tests

```powershell
cd backend; ..\.venv\Scripts\python -m pytest -q        # backend
cd studio;  npx tsc --noEmit -p .; node render/test-render.mjs   # video engine
```
