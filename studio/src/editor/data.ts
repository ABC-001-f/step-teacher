// Cached server resources (fonts, engines, voices, templates, settings) with a tiny hook.
import { useEffect, useState } from 'react';
import { errorMessage } from './api';

interface Entry<T> { data?: T; error?: string; promise?: Promise<T>; listeners: Set<() => void> }
const cache = new Map<string, Entry<unknown>>();

function entry<T>(key: string): Entry<T> {
  let e = cache.get(key) as Entry<T> | undefined;
  if (!e) {
    e = { listeners: new Set() };
    cache.set(key, e as Entry<unknown>);
  }
  return e;
}

export function loadResource<T>(key: string, fetcher: () => Promise<T>, force = false): Promise<T> {
  const e = entry<T>(key);
  if (!force && e.promise) return e.promise;
  e.promise = fetcher().then(
    (d) => {
      e.data = d;
      e.error = undefined;
      e.listeners.forEach((l) => l());
      return d;
    },
    (err) => {
      e.error = errorMessage(err);
      e.promise = undefined;
      e.listeners.forEach((l) => l());
      throw err;
    },
  );
  return e.promise;
}

export function invalidate(key: string): void {
  const e = cache.get(key);
  if (e) e.promise = undefined;
}

/** `[data, error, reload]` for a cached resource; `key` null disables loading. */
export function useResource<T>(key: string | null, fetcher: () => Promise<T>): [T | undefined, string | undefined, () => void] {
  const [, force] = useState(0);
  useEffect(() => {
    if (!key) return;
    const e = entry<T>(key);
    const l = () => force((n) => n + 1);
    e.listeners.add(l);
    if (!e.promise && e.data === undefined) loadResource(key, fetcher).catch(() => undefined);
    return () => {
      e.listeners.delete(l);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!key) return [undefined, undefined, () => undefined];
  const e = entry<T>(key);
  return [e.data, e.error, () => void loadResource(key, fetcher, true).catch(() => undefined)];
}
