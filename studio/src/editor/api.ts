// Typed fetch client for the Step Teacher backend (see ARCHITECTURE.md "REST API").
// Base URL is the same origin: Vite proxies /api /files /fonts /previews to the backend in dev,
// and the backend serves the built editor in production.
import type { Script } from '../shared/types';

export interface ProjectMeta {
  id: string;
  name: string;
  title: string;
  created: string | number;
  updated: string | number;
  duration: number;
  sceneCount: number;
  thumbnailUrl: string | null;
}
export interface ProjectDetail { meta: ProjectMeta; script: Script; recovered: boolean }
export interface ValidationIssue { path: string; message: string }
export interface ValidationReport { ok: boolean; errors: ValidationIssue[]; warnings: string[]; script: Script | null }
export interface TemplateInfo { id: string; name: string; description: string }
export interface FontInfo { name: string; file: string; handwriting: boolean }
export interface TtsEngine { id: string; name: string; available: boolean; offline: boolean; note?: string | null }
export interface Voice { id: string; name: string; locale: string; gender: string }
export interface Health { ok: boolean; version: string; node?: string | null; remotion?: string | null; ttsEngines: TtsEngine[] }
export interface AssetInfo { path: string; kind: 'image' | 'audio' | 'other'; size: number; url: string }
export interface ImageResult {
  title: string; thumbUrl: string; url: string; width: number; height: number;
  credit: string; license: string; pageUrl: string;
}
export interface Settings {
  palette: Record<string, string>;
  defaults: Record<string, unknown>;
  pronunciations: Record<string, string>;
  recentProjects: string[];
}
export type RenderStatus = 'queued' | 'bundling' | 'rendering' | 'done' | 'error' | 'cancelled';
export interface RenderJob {
  id: string; projectId: string; kind: 'video' | 'still'; status: RenderStatus; progress: number;
  message?: string | null; output?: string | null; outputUrl?: string | null; log?: string | string[] | null;
  startedAt?: string | number | null; finishedAt?: string | number | null;
}
export interface RenderRequest { kind: 'video' | 'still'; width: number; height: number; fps: number; frame?: number; crf?: number }
export interface YoutubeInfo {
  title: string; titles: string[]; description: string; chapters: { time: string | number; title: string }[];
  tags: string[]; srt: string;
}
export interface NarrationResult { script: Script; generated: number; skipped: number; failed: { id: string; error: string }[] }
export interface HistoryEntry { file: string; time: string | number }

export class ApiError extends Error {
  status: number;
  detail: unknown;
  constructor(message: string, status: number, detail?: unknown) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

export const OFFLINE_MESSAGE =
  'Cannot reach the Step Teacher backend (port 8765). Start it with "uvicorn app.main:app --port 8765" in the backend folder.';

function describeDetail(detail: unknown): string {
  if (!detail) return '';
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((d) => {
        if (d && typeof d === 'object') {
          const o = d as { loc?: unknown[]; msg?: string; message?: string; path?: string };
          const where = o.path ?? (Array.isArray(o.loc) ? o.loc.join('.') : '');
          return `${where ? where + ': ' : ''}${o.msg ?? o.message ?? JSON.stringify(d)}`;
        }
        return String(d);
      })
      .join('\n');
  }
  if (typeof detail === 'object') {
    const o = detail as { errors?: ValidationIssue[]; message?: string };
    if (Array.isArray(o.errors)) return o.errors.map((e) => `${e.path}: ${e.message}`).join('\n');
    if (o.message) return o.message;
  }
  return JSON.stringify(detail);
}

async function request<T>(method: string, url: string, body?: unknown, init?: RequestInit): Promise<T> {
  let res: Response;
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  try {
    res = await fetch(url, {
      method,
      headers: body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : undefined,
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
      ...init,
    });
  } catch {
    throw new ApiError(OFFLINE_MESSAGE, 0);
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const detail = data && typeof data === 'object' && 'detail' in (data as object) ? (data as { detail: unknown }).detail : data;
    let msg = describeDetail(detail) || `${res.status} ${res.statusText}`;
    // Vite's proxy answers 500/502/504 with an empty or HTML body when the backend is down.
    if (res.status === 502 || res.status === 504 || (res.status === 500 && (!text || /ECONNREFUSED/i.test(text))))
      msg = OFFLINE_MESSAGE;
    throw new ApiError(msg, res.status, detail);
  }
  return data as T;
}

const get = <T>(url: string) => request<T>('GET', url);
const post = <T>(url: string, body?: unknown) => request<T>('POST', url, body ?? {});
const put = <T>(url: string, body?: unknown) => request<T>('PUT', url, body);
const patch = <T>(url: string, body?: unknown) => request<T>('PATCH', url, body);
const del = <T>(url: string) => request<T>('DELETE', url);
const enc = encodeURIComponent;

export const api = {
  health: () => get<Health>('/api/health'),
  schema: () => get<unknown>('/api/schema'),
  templates: () => get<TemplateInfo[]>('/api/templates'),
  template: (id: string) => get<Script>(`/api/templates/${enc(id)}`),
  fonts: () => get<FontInfo[]>('/api/fonts'),

  // projects
  projects: () => get<ProjectMeta[]>('/api/projects'),
  createProject: (name: string, templateId?: string | null) =>
    post<ProjectDetail>('/api/projects', templateId ? { name, templateId } : { name }),
  project: (id: string) => get<ProjectDetail>(`/api/projects/${enc(id)}`),
  saveScript: (id: string, script: Script) =>
    put<{ ok: boolean; script: Script; warnings: string[] }>(`/api/projects/${enc(id)}/script`, { script }),
  renameProject: (id: string, name: string) => patch<ProjectMeta>(`/api/projects/${enc(id)}`, { name }),
  duplicateProject: (id: string, name?: string) =>
    post<ProjectMeta>(`/api/projects/${enc(id)}/duplicate`, name ? { name } : {}),
  deleteProject: (id: string) => del<{ ok: boolean }>(`/api/projects/${enc(id)}`),
  history: (id: string) => get<HistoryEntry[]>(`/api/projects/${enc(id)}/history`),
  restoreHistory: (id: string, file: string) =>
    post<ProjectDetail>(`/api/projects/${enc(id)}/history/restore`, { file }),

  // script import / prompts (no AI calls: prompts are copied to any external AI by the user)
  validate: (payload: { text?: string; script?: Script }) => post<ValidationReport>('/api/script/validate', payload),
  fromSteps: (text: string, title?: string) =>
    post<ValidationReport>('/api/script/from-steps', title ? { text, title } : { text }),
  importScript: (id: string, text: string, mode: 'replace' | 'append' | 'scene', sceneId?: string) =>
    post<{ report: ValidationReport; script: Script }>(`/api/projects/${enc(id)}/import`, { text, mode, sceneId }),
  promptLesson: (p: { topic: string; level?: string; sceneCount?: number; notes?: string; aspect?: string }) =>
    post<{ prompt: string }>('/api/prompt/lesson', p),
  promptScene: (script: Script, sceneId: string, instruction: string) =>
    post<{ prompt: string }>('/api/prompt/scene', { script, sceneId, instruction }),
  promptFix: (text: string, errors: ValidationIssue[]) => post<{ prompt: string }>('/api/prompt/fix', { text, errors }),
  promptYoutube: (script: Script) => post<{ prompt: string }>('/api/prompt/youtube', { script }),

  // narration
  ttsEngines: () => get<TtsEngine[]>('/api/tts/engines'),
  ttsVoices: (engine: string) => get<Voice[]>(`/api/tts/voices?engine=${enc(engine)}`),
  ttsPreview: (p: { text: string; engine?: string; voice?: string; rate?: number }) =>
    post<{ url: string; duration: number }>('/api/tts/preview', p),
  generateNarration: (id: string, eventIds: string[] | null, force = false) =>
    post<NarrationResult>(`/api/projects/${enc(id)}/narration/generate`, { eventIds, force }),
  uploadNarration: (id: string, eventId: string, file: File) => {
    const fd = new FormData();
    fd.append('eventId', eventId);
    fd.append('file', file);
    return request<{ script: Script }>('POST', `/api/projects/${enc(id)}/narration/upload`, fd);
  },
  deleteNarration: (id: string, eventId: string) =>
    del<{ script: Script }>(`/api/projects/${enc(id)}/narration/${enc(eventId)}`),

  // assets & images
  assets: (id: string) => get<AssetInfo[]>(`/api/projects/${enc(id)}/assets`),
  uploadAsset: (id: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ path: string; url: string }>('POST', `/api/projects/${enc(id)}/assets`, fd);
  },
  assetFromUrl: (id: string, url: string) =>
    post<{ path: string; url: string }>(`/api/projects/${enc(id)}/assets/from-url`, { url }),
  imageSearch: (q: string, limit = 20) => get<ImageResult[]>(`/api/images/search?q=${enc(q)}&limit=${limit}`),

  // settings
  settings: () => get<Settings>('/api/settings'),
  saveSettings: (partial: Partial<Settings>) => put<Settings>('/api/settings', partial),

  // render
  render: (id: string, req: RenderRequest) => post<{ jobId: string; warnings?: string[] }>(`/api/projects/${enc(id)}/render`, req),
  renderJob: (jobId: string) => get<RenderJob>(`/api/render/${enc(jobId)}`),
  cancelRender: (jobId: string) => post<unknown>(`/api/render/${enc(jobId)}/cancel`),
  renderJobs: (projectId: string) => get<RenderJob[]>(`/api/render?projectId=${enc(projectId)}`),

  // youtube
  youtube: (id: string) => get<YoutubeInfo>(`/api/projects/${enc(id)}/youtube`),
  exportSrt: (id: string) => post<{ path: string; url: string }>(`/api/projects/${enc(id)}/youtube/export-srt`),
};

/** URL of a project file ("images/x.png" -> "/files/<id>/images/x.png"). Absolute URLs pass through. */
export function fileUrl(projectId: string, path: string): string {
  if (/^(https?:|data:|blob:)/i.test(path) || path.startsWith('/')) return path;
  return `/files/${enc(projectId)}/${path.split('/').map(enc).join('/')}`;
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

/** Save keepalive request used from `beforeunload` (sendBeacon cannot PUT). Best effort. */
export function saveScriptKeepalive(id: string, script: Script): void {
  try {
    const body = JSON.stringify({ script });
    if (body.length > 60000) return; // keepalive bodies are limited to 64 KB; the localStorage draft covers the rest
    void fetch(`/api/projects/${enc(id)}/script`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* ignore */
  }
}
