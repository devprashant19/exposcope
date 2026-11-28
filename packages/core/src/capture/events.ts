/**
 * @module @exposcope/core/capture/events
 * What: Parses intercepted Flagsmith `POST .../v1/events` batches and `.../identities/` / `.../flags/` responses.
 * Why: Extracts ground-truth `$flag_exposure` and custom metric events while redacting keys.
 * Flagsmith source: Verified `{ events: [...] }` body shape in SDK `12.6.0` (Phase 0 Spike S1) and `sdk_events.py`.
 */

import type { CapturedEvent, ServerFlagState } from '../model.js';

export interface RawFlagsmithEvent {
  event?: string;
  feature_name?: string | null;
  identifier?: string | null;
  value?: unknown;
  traits?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  timestamp?: number;
}

export function parseEventBatchBody(body: unknown): RawFlagsmithEvent[] {
  if (Array.isArray(body)) {
    return body as RawFlagsmithEvent[];
  }
  if (body && typeof body === 'object' && Array.isArray((body as { events?: unknown }).events)) {
    return (body as { events: RawFlagsmithEvent[] }).events;
  }
  return [];
}

export function toCapturedEvents(
  rawEvents: RawFlagsmithEvent[],
  meta: {
    sentAt: number;
    phase: 'natural' | 'flush' | 'server';
    delivered: boolean;
    status?: number;
    error?: string;
  },
): CapturedEvent[] {
  return rawEvents.map((ev) => ({
    event: String(ev.event ?? ''),
    feature_name: ev.feature_name ?? null,
    identifier: ev.identifier ?? null,
    value: ev.value !== undefined && ev.value !== null ? String(ev.value) : null,
    traits: ev.traits ?? null,
    metadata: ev.metadata ?? null,
    timestamp: typeof ev.timestamp === 'number' ? ev.timestamp : meta.sentAt,
    sentAt: meta.sentAt,
    phase: meta.phase,
    delivered: meta.delivered,
    ...(meta.status !== undefined ? { status: meta.status } : {}),
    ...(meta.error !== undefined ? { error: meta.error } : {}),
  }));
}

export function parseFlagsPayload(payload: unknown): Record<string, ServerFlagState> {
  const list: unknown[] = Array.isArray(payload)
    ? payload
    : payload &&
        typeof payload === 'object' &&
        Array.isArray((payload as { flags?: unknown }).flags)
      ? (payload as { flags: unknown[] }).flags
      : [];

  const out: Record<string, ServerFlagState> = {};
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const f = item as {
      feature?: { name?: string };
      enabled?: boolean;
      feature_state_value?: unknown;
      variant?: string | null;
      metadata?: { experiment?: { id?: number; name?: string; in_experiment?: boolean } };
    };
    const name = f.feature?.name;
    if (!name) continue;
    const normName = name.toLowerCase().replace(/ /g, '_');
    const exp = f.metadata?.experiment;
    out[normName] = {
      enabled: Boolean(f.enabled),
      value: f.feature_state_value ?? null,
      variant: f.variant ?? (f.feature_state_value != null ? String(f.feature_state_value) : null),
      experiment:
        exp && typeof exp.id === 'number'
          ? {
              id: exp.id,
              name: exp.name,
              inExperiment: Boolean(exp.in_experiment),
            }
          : null,
    };
  }
  return out;
}
