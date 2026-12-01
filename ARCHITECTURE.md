# Step Teacher — Architecture & Interface Contract

Step Teacher is a local desktop studio that turns a lesson script (JSON) into a
blackboard-style teaching video: black board, colourful handwriting, progressive
equations, diagrams and graphs, with per-step narration synchronised to the writing.

**No AI API is built into the studio.** The one exception is the unattended GitHub autopilot
(`backend/app/autopilot.py` + `backend/app/gemini.py`, see automation/README.md), which calls
Gemini with a repository secret. The studio generates a *prompt* the user pastes into any AI
(ChatGPT, Claude, Gemini…); the user pastes the AI's JSON reply back, the app validates
and imports it. A plain "steps" text format is also accepted.

```
step teacher/
  backend/            Python 3.12+ FastAPI app (port 8765)
    app/
      config.py       paths/ports (env overridable)
      schema.py       Pydantic lesson schema  <-- THE contract (mirror: studio/src/shared/types.ts)
      timing.py       narration-aware auto-timing (mirror: studio/src/shared/timing.ts)
      ...             see "Backend modules" below
    tests/
  studio/             Node package: editor UI (Vite + React 19) and video engine (Remotion 4.0.540)
    src/shared/       types.ts, timing.ts        (shared by editor + video)
    src/video/        Remotion compositions & event components (used by editor Player AND renderer)
    src/editor/       the editor application
    render/render.mjs bundles src/video/index.ts and renders MP4 / PNG
  projects/           user projects (created at runtime)
  data/               SQLite settings db, TTS previews
```

## Runtime

* Backend: `uvicorn app.main:app --port 8765` (from `backend/`). In production it also serves `studio/dist`.
* Editor dev server: `npm run dev` in `studio/` (port 5173, proxies `/api`, `/files`, `/fonts`, `/previews` to 8765).
* Rendering: backend spawns `node studio/render/render.mjs <job.json>`; Remotion loads audio/images/fonts over HTTP from the backend.

## Timing model (see timing.py docstring)

Scenes play sequentially. Inside a scene each event has `start` (relative to scene),
`duration` (visual animation length) and optional `narration`. `sync` = `after` (default:
after everything so far / after `dependsOn`), `with` (together with `dependsOn[0]` or the
previous event) or `manual` (keep `start`). Step end = max(visual end, narration end), using
the **measured** audio duration when audio exists. Editor dragging an event sets `sync: "manual"`.
Visual objects stay on the board until the scene ends, an `erase`/`transition` removes them, or `exitAt`.

Target references: `"event_id"` or `"event_id#N"` = segment N of a write event / part N of an equation.

## Render job file (backend → render.mjs)

```json
{
  "kind": "video" | "still",
  "compositionId": "Lesson" | "Thumbnail",
  "props": { "script": {...}, "assetBase": "http://127.0.0.1:8765/files/<projectId>/",
             "apiBase": "http://127.0.0.1:8765", "output": {"width":1920,"height":1080,"fps":30},
             "thumbnail": {"title": "...", "subtitle": "...", "frame": 0} },
  "output": "C:/abs/path/out.mp4",
  "frame": 0,
  "crf": 18,
  "concurrency": null
}
```
render.mjs prints line-based status on stdout:
`STATUS bundling` · `STATUS rendering` · `PROGRESS 0.4213` · `DONE <abs output path>` · `ERROR <message>`; exit code 0 on success.

## Video engine exports (studio/src/video)

* `index.ts` — `registerRoot(Root)`; compositions `Lesson` and `Thumbnail` (props: `LessonProps`), dimensions/fps/duration via `calculateMetadata` from `props.output` + script duration.
* `Lesson.tsx` — `export const Lesson: React.FC<LessonProps>` (used by editor `<Player>` too). `props.subscribeCta === false` hides the Like & Subscribe overlay.
* `SubscribeCta.tsx` — bottom-centre Like & Subscribe animation; `ctaStartTimes(duration)` = every 180 s, or middle + end when shorter than 3 min.
* `Thumbnail.tsx` — `export const Thumbnail: React.FC<LessonProps>`.
* `layout.ts` — `getEventBox(ev, script): Box | null` (canvas coords; for editor selection overlay & targets), `resolveAsset(src, assetBase)`.
* `fonts.ts` — `loadFont(name, apiBase): Promise<opentype.Font>`, `useFont(name, apiBase)` (delayRender-safe), `fontUrl(name, apiBase)`.
* `timeline.ts` — `sceneAt(script, t)`, visibility helpers.

## REST API (backend, JSON unless noted)

Health / meta
* `GET /api/health` → `{ok, version, node, remotion, ttsEngines:[{id,name,available,offline,note}]}`
* `GET /api/schema` → JSON Schema of `Script`
* `GET /api/templates` → `[{id,name,description}]` · `GET /api/templates/{id}` → `Script`
* `GET /api/fonts` → `[{name, file, handwriting}]` · `GET /fonts/file/{name}` → font file (by family name, e.g. `Ink%20Free`)

Projects
* `GET /api/projects` → `[ProjectMeta]` where `ProjectMeta = {id,name,title,created,updated,duration,sceneCount,thumbnailUrl|null}`
* `POST /api/projects {name, templateId?}` → `ProjectDetail = {meta, script, recovered:false}`
* `GET /api/projects/{id}` → `ProjectDetail` (`recovered: true` if script.json was corrupt and a backup was used)
* `PUT /api/projects/{id}/script {script}` → `{ok:true, script, warnings}` (validated, retimed, online images localized, saved atomically + history snapshot). Invalid → HTTP 422 `{detail: ValidationReport}`
* `PATCH /api/projects/{id} {name}` → `ProjectMeta` · `POST /api/projects/{id}/duplicate {name?}` → `ProjectMeta` · `DELETE /api/projects/{id}` → `{ok}`
* `GET /api/projects/{id}/history` → `[{file, time}]` · `POST /api/projects/{id}/history/restore {file}` → `ProjectDetail`

Script import / prompts (no AI calls - prompts are copied to any external AI by the user)
* `ValidationReport = {ok, errors:[{path,message}], warnings:[string], script: Script|null}`
* `POST /api/script/validate {text?|script?}` → `ValidationReport` (lenient: strips ``` fences, trailing commas, fills ids/durations, string narration ok)
* `POST /api/script/from-steps {text, title?}` → `ValidationReport` (plain steps format, see prompts.py)
* `POST /api/projects/{id}/import {text, mode:"replace"|"append"|"scene", sceneId?}` → `{report, script}`; merges keeping events with `edited` or `origin=="user"`; saves.
* `POST /api/prompt/lesson {topic, level?, sceneCount?, notes?, aspect?}` → `{prompt}`
* `POST /api/prompt/scene {script, sceneId, instruction}` → `{prompt}` (AI returns one scene JSON)
* `POST /api/prompt/fix {text, errors}` → `{prompt}` · `POST /api/prompt/youtube {script}` → `{prompt}`

Narration (free TTS: `edge` = Microsoft Edge neural voices (online, no key), `sapi` = Windows offline voices)
* `GET /api/tts/engines` → `[{id,name,available,offline,note}]` · `GET /api/tts/voices?engine=edge` → `[{id,name,locale,gender}]`
* `POST /api/tts/preview {text, engine?, voice?, rate?}` → `{url, duration}` (`url` like `/previews/x.mp3`)
* `POST /api/projects/{id}/narration/generate {eventIds?:string[]|null, force?:bool}` → `{script, generated, skipped, failed:[{id,error}]}` (only stale/missing segments unless force; measures real durations; retimes; saves)
* `POST /api/projects/{id}/narration/upload` multipart `eventId`, `file` → `{script}` · `DELETE /api/projects/{id}/narration/{eventId}` → `{script}`

Assets & images
* `GET /api/projects/{id}/assets` → `[{path, kind:"image"|"audio"|"other", size, url}]`
* `POST /api/projects/{id}/assets` multipart `file` → `{path, url}` (images → `images/`, audio → `assets/`)
* `POST /api/projects/{id}/assets/from-url {url}` → `{path, url}` (downloads online image into `images/`)
* `GET /api/images/search?q=&limit=20` → `[{title, thumbUrl, url, width, height, credit, license, pageUrl}]` (Wikimedia Commons, no key)
* `GET /files/{projectId}/{path}` → raw project file (HTTP Range supported) · `GET /previews/{file}`

Settings (SQLite)
* `GET /api/settings` → `{palette, defaults, pronunciations:{word:spoken}, recentProjects:[id]}` · `PUT /api/settings {partial}` → same

Render
* `POST /api/projects/{id}/render {kind:"video"|"still", width, height, fps, frame?, crf?}` → `{jobId}`
* `GET /api/render/{jobId}` → `{id, projectId, kind, status:"queued"|"bundling"|"rendering"|"done"|"error"|"cancelled", progress, message, output, outputUrl, log, startedAt, finishedAt}`
* `POST /api/render/{jobId}/cancel` · `GET /api/render?projectId=` → list

YouTube
* `GET /api/projects/{id}/youtube` → `{title, titles, description, chapters:[{time,title}], tags, srt}`
* `POST /api/projects/{id}/youtube/export-srt` → `{path, url}`

## Project folder

```
projects/<id>/
  project.json            meta {id,name,created,updated,thumbnail}
  script.json             current script (atomic writes)
  script.original.json    last imported AI/steps version
  scenes/<sceneId>.original.json   per-scene imported originals
  assets/ audio/ images/ exports/ thumbnails/
  .history/               rolling autosave snapshots (crash recovery)
```
