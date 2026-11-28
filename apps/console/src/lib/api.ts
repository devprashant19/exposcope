/**
 * @module console/lib/api
 * What: Tiny fetch layer with an in-memory cache and a `useApi` hook for the `exposcope ui` JSON API.
 * Why: Pages render instantly from cache when navigating back and forth (list -> detail -> list), which
 *      keeps shared-layout transitions smooth; no extra dependency (no react-query).
 * Data source: `/api/runs`, `/api/runs/:id`, `/api/runs/:id/sessions`, `/api/lab`, `/api/live/status`.
 */
import { useEffect, useState } from 'react';

const cache = new Map<string, unknown>();
const inflight = new Map<string, Promise<unknown>>();

export async function fetchJson<T>(url: string, opts: { fresh?: boolean } = {}): Promise<T> {
  if (!opts.fresh && cache.has(url)) return cache.get(url) as T;
  const existing = inflight.get(url);
  if (existing && !opts.fresh) return existing as Promise<T>;
  const p = fetch(url, { headers: { Accept: 'application/json' } })
    .then(async (r) => {
      if (!r.ok) {
        let msg = `${r.status} ${r.statusText}`;
        try {
          const body = (await r.json()) as { error?: string };
          if (body.error) msg = body.error;
        } catch {
          // ignore non-JSON error bodies
        }
        throw new Error(msg);
      }
      return (await r.json()) as T;
    })
    .then((data) => {
      cache.set(url, data);
      return data;
    })
    .finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

export function peekCache<T>(url: string): T | undefined {
  return cache.get(url) as T | undefined;
}

export interface ApiState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
}

export function useApi<T>(url: string | null): ApiState<T> {
  const [state, setState] = useState<ApiState<T>>(() => ({
    data: url ? peekCache<T>(url) : undefined,
    error: null,
    loading: url ? !cache.has(url) : false,
  }));
  useEffect(() => {
    if (!url) return;
    let alive = true;
    const cached = peekCache<T>(url);
    setState({ data: cached, error: null, loading: cached === undefined });
    fetchJson<T>(url)
      .then((data) => alive && setState({ data, error: null, loading: false }))
      .catch(
        (err: unknown) =>
          alive &&
          setState({
            data: undefined,
            error: err instanceof Error ? err.message : String(err),
            loading: false,
          }),
      );
    return () => {
      alive = false;
    };
  }, [url]);
  return state;
}

export function runUrl(runId: string): string {
  return `/api/runs/${encodeURIComponent(runId)}`;
}

/** Run artifacts (screenshots, frames, reports) are served by `exposcope ui` under /runs/<runId>/. */
export function artifactUrl(runId: string, rel: string): string {
  return `/runs/${encodeURIComponent(runId)}/${rel.split('/').map(encodeURIComponent).join('/')}`;
}
