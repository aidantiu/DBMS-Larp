import { ApiError, readRunStream } from '../../lib/http';
import type { RunEvent, RunRecord } from '../../lib/models';
import type { DemoMode, SwitchState } from './presets';

// Same-origin demo routes (server/demoRunner.ts). The browser names a mode; the server holds the
// runner key and builds the request body.

async function send<T>(path: string, init: { method?: 'GET' | 'POST'; signal?: AbortSignal; body?: unknown } = {}): Promise<T> {
  const response = await fetch(path, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    signal: init.signal,
    headers: { Accept: 'application/json', ...(init.method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
    body: init.method === 'POST' ? JSON.stringify(init.body ?? {}) : undefined,
  });
  const body: unknown = (response.headers.get('content-type') ?? '').includes('application/json') ? await response.json() : null;
  if (!response.ok) {
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error : `${response.status} ${response.statusText || 'Demo request failed'}`;
    throw new ApiError(response.status, message, body);
  }
  if (body === null) throw new ApiError(response.status, 'Expected JSON from the demo server, not a page or proxy fallback.');
  return body as T;
}

const runPath = (id: string) => `/demo-runner/runs/${encodeURIComponent(id)}`;

export const getDemoConfig = (signal?: AbortSignal) => send<{ runner_configured: boolean; db_switch: boolean }>('/demo-runner/config', { signal });
/** With the Host A switch on, the server answers 202 and the switch state; without it, the runner's `{id}`. */
export const startDemoRun = (mode: DemoMode) => send<{ id: string } | SwitchState>('/demo-runner/runs', { method: 'POST', body: { mode } });
export const getDemoSwitch = (signal?: AbortSignal) => send<SwitchState>('/demo-runner/switch', { signal });
export const getDemoRun = (id: string, signal?: AbortSignal) => send<RunRecord>(runPath(id), { signal });
export const cancelDemoRun = (id: string) => send<RunRecord>(`${runPath(id)}/cancel`, { method: 'POST' });

/** Live client-side k6 samples until the run ends; resolves with the k6 summary. */
export async function streamDemoRun(id: string, onMetric: (event: RunEvent) => void, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(`${runPath(id)}/stream`, { credentials: 'same-origin', cache: 'no-store', signal, headers: { Accept: 'text/event-stream' } });
  return readRunStream(response, onMetric);
}
