# Step Teacher - backend

FastAPI server for the Step Teacher studio: projects, lenient script import, prompt
builders for external AIs (no AI API is called), free narration (Edge neural voices /
offline Windows voices), Wikimedia image search, fonts, render queue and YouTube helpers.
The REST contract is in `../ARCHITECTURE.md`; the script schema is `app/schema.py`.

## Run

From `backend/` (the virtualenv lives at the repository root):

```powershell
..\.venv\Scripts\python -m app          # http://127.0.0.1:8765
# or, with auto-reload while developing:
..\.venv\Scripts\python -m uvicorn app.main:app --port 8765 --reload
```

Then start the editor dev server (`npm run dev` in `studio/`, port 5173) or build it
(`npm run build`); when `studio/dist/index.html` exists the backend also serves the editor at `/`.

Quick checks: `GET /api/health`, `GET /api/templates`, `GET /api/fonts`.

## Configuration (environment or `../.env`)

| variable | default |
|---|---|
| `STEP_TEACHER_PROJECTS` | `<repo>/projects` |
| `STEP_TEACHER_DATA` | `<repo>/data` (SQLite settings, voice/font caches, TTS previews) |
| `STEP_TEACHER_STUDIO` | `<repo>/studio` |
| `STEP_TEACHER_HOST` / `STEP_TEACHER_PORT` | `127.0.0.1` / `8765` |
| `STEP_TEACHER_NODE` | `node` on PATH (used for `studio/render/render.mjs`) |

## Tests

```powershell
..\.venv\Scripts\python -m pytest -q             # all tests (network tests skip when offline)
..\.venv\Scripts\python -m pytest -q -m "not network"
```

Tests use temporary project/data folders, never your real projects.

## Modules (`app/`)

| module | purpose |
|---|---|
| `normalize.py` | `extract_json` (fences, prose, comments, trailing commas), `normalize_raw` (shape fixes, ids, durations), `validate` -> `ValidationReport` |
| `steps_parser.py` | plain `BOARD || NARRATION` steps format -> script with auto layout |
| `prompts.py` | lesson / scene / fix / YouTube prompts to paste into any AI |
| `merge.py` | replace / append / scene imports that keep hand-edited (`edited`) and user (`origin: "user"`) events |
| `storage.py` | project folders, atomic writes, `.history` snapshots, crash recovery, trash |
| `db.py` | SQLite settings (palette, defaults, pronunciations, output) and recent projects |
| `templates.py` | starter lessons (blank, linear equation, Newton's 2nd law, bonding, quadratic, for-loop) |
| `tts/` | `edge` (online neural, mp3) and `sapi` (offline Windows, wav) engines, pronunciation dictionary |
| `narration.py` | per-event audio generation (hash-based caching, concurrency 4), uploads, previews |
| `audio.py` | duration measurement (mutagen / wave) |
| `images.py` | Wikimedia Commons search, image download, localizing online images into projects |
| `fonts.py` | font discovery with a built-in TrueType/OpenType `name` table reader |
| `render.py` | render queue running `node studio/render/render.mjs <job.json>` |
| `youtube.py` | SRT subtitles, chapters, titles, description, tags |
| `api/` | FastAPI routers per area; `main.py` wires them plus `/files`, `/previews` and the SPA |

## Steps format

```
# Scene title
[yellow] 2x + 4 = 6 || Here is our equation.
$2x = 6 - 4$ || Subtract four from both sides.
eq: x = \frac{2}{2} || Divide both sides by two.
text: Remember! || A typeset note.
|| Narration only.
---            (clear the board)
```
