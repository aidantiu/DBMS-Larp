import type { Id, Mode, OperatorSession, RunEvent } from './models';

export interface RequestScope {
  userId: Id;
  mode: Mode;
  csrfToken: string;
}

export interface ApiResponse<T> {
  data: T;
  status: number;
  timing: Record<string, number>;
  queryTimeMs: number | null;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  mode?: Mode;
  idempotencyKey?: string;
}

export class ApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly body: unknown = null) {
    super(message);
    this.name = 'ApiError';
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The request could not be completed.';
}

export function parseServerTiming(value: string | null): Record<string, number> {
  const result: Record<string, number> = {};
  for (const metric of value?.split(',') ?? []) {
    const match = /^\s*([\w-]+)\s*;.*?\bdur\s*=\s*(\d+(?:\.\d+)?)/.exec(metric);
    if (match) result[match[1]] = Number(match[2]);
  }
  return result;
}

function requestHeaders(scope: RequestScope, application: boolean, options: RequestOptions): Headers {
  const headers = new Headers({ Accept: 'application/json', 'X-Operator-CSRF': scope.csrfToken });
  if (application) {
    headers.set('X-User-Id', scope.userId);
    headers.set('X-DB-Mode', options.mode ?? scope.mode);
  }
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  if (options.idempotencyKey) headers.set('Idempotency-Key', options.idempotencyKey);
  return headers;
}

async function decode<T>(response: Response): Promise<ApiResponse<T>> {
  const contentType = response.headers.get('content-type') ?? '';
  const data: unknown = response.status === 204
    ? undefined
    : contentType.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) {
    const message = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
      ? data.error : `${response.status} ${response.statusText || 'Request failed'}`;
    throw new ApiError(response.status, message, data);
  }
  if (response.status !== 204 && !contentType.includes('application/json')) {
    throw new ApiError(response.status, 'Expected a JSON API response, not a page or proxy fallback.');
  }
  const queryHeader = response.headers.get('X-Query-Time-Ms');
  const queryTime = queryHeader === null ? null : Number(queryHeader);
  return {
    data: data as T,
    status: response.status,
    timing: parseServerTiming(response.headers.get('Server-Timing')),
    queryTimeMs: queryTime !== null && Number.isFinite(queryTime) ? queryTime : null,
  };
}

async function scopedRequest<T>(scope: RequestScope, prefix: '/api' | '/runner', path: string, options: RequestOptions): Promise<ApiResponse<T>> {
  const response = await fetch(`${prefix}${path}`, {
    method: options.method ?? 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: requestHeaders(scope, prefix === '/api', options),
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
  });
  return decode<T>(response);
}

export function apiRequest<T>(scope: RequestScope, path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
  return scopedRequest<T>(scope, '/api', path, options);
}

export function runnerRequest<T>(scope: RequestScope, path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
  return scopedRequest<T>(scope, '/runner', path, options);
}

let sessionBootstrap: Promise<OperatorSession> | undefined;

export function getOperatorSession(signal?: AbortSignal): Promise<OperatorSession> {
  if (signal?.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
  // Bootstrap issues a cookie. Complete one shared fetch even if a StrictMode mount
  // goes away, so racing Set-Cookie responses cannot disagree with the cached CSRF token.
  sessionBootstrap ??= fetch('/session', {
    credentials: 'same-origin', cache: 'no-store',
    headers: { Accept: 'application/json' },
  }).then(response => decode<OperatorSession>(response)).then(response => response.data)
    .finally(() => { sessionBootstrap = undefined; });
  return sessionBootstrap;
}

export function scopeKey(scope: RequestScope, ...parts: readonly (string | number | null | undefined)[]): readonly unknown[] {
  return ['scope', scope.userId, scope.mode, ...parts];
}

export interface SseFrame { event: string; data: string }

export class SseDecoder {
  private buffer = '';
  private event = '';
  private data: string[] = [];

  push(chunk: string): SseFrame[] {
    this.buffer += chunk;
    const frames: SseFrame[] = [];
    for (;;) {
      const separator = this.buffer.search(/[\r\n]/);
      if (separator < 0) break;
      const isCR = this.buffer[separator] === '\r';
      if (isCR && separator + 1 === this.buffer.length) break;
      const line = this.buffer.slice(0, separator);
      const width = isCR && this.buffer[separator + 1] === '\n' ? 2 : 1;
      this.buffer = this.buffer.slice(separator + width);
      if (!line) {
        if (this.data.length) frames.push({ event: this.event || 'message', data: this.data.join('\n') });
        this.event = '';
        this.data = [];
      } else if (!line.startsWith(':')) {
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        let value = colon < 0 ? '' : line.slice(colon + 1);
        if (value.startsWith(' ')) value = value.slice(1);
        if (field === 'data') this.data.push(value);
        if (field === 'event') this.event = value;
      }
    }
    return frames;
  }
}

function metricEvent(value: unknown): RunEvent {
  if (!value || typeof value !== 'object') throw new Error('The runner sent an invalid metric event.');
  const event = value as Record<string, unknown>;
  for (const key of ['t', 'rps', 'p95_ms', 'error_rate']) {
    if (typeof event[key] !== 'number' || !Number.isFinite(event[key])) throw new Error('The runner sent an invalid metric event.');
  }
  if ((event.rps as number) < 0 || (event.p95_ms as number) < 0 || (event.error_rate as number) < 0 || (event.error_rate as number) > 1) {
    throw new Error('The runner sent an out-of-range metric event.');
  }
  return event as unknown as RunEvent;
}

export async function streamRun(scope: RequestScope, runId: string, onMetric: (event: RunEvent) => void, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(`/runner/runs/${encodeURIComponent(runId)}/stream`, {
    credentials: 'same-origin', cache: 'no-store', signal,
    headers: { Accept: 'text/event-stream', 'X-Operator-CSRF': scope.csrfToken },
  });
  return readRunStream(response, onMetric);
}

/** Reads a runner metric stream to its `done` event and returns the summary it carries. */
export async function readRunStream(response: Response, onMetric: (event: RunEvent) => void): Promise<unknown> {
  if (!response.ok) await decode<never>(response);
  if (!response.headers.get('content-type')?.includes('text/event-stream') || !response.body) {
    throw new Error('The runner did not return a metric stream.');
  }
  const reader = response.body.getReader();
  const text = new TextDecoder();
  const decoder = new SseDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw new Error('The metric stream ended without a final event. Read the run status before reconnecting.');
      for (const frame of decoder.push(text.decode(value, { stream: true }))) {
        if (frame.event === 'done') {
          const summary: unknown = JSON.parse(frame.data);
          return summary;
        }
        if (frame.event === 'message') onMetric(metricEvent(JSON.parse(frame.data)));
      }
    }
  } finally {
    try {
      await reader.cancel();
    } finally {
      reader.releaseLock();
    }
  }
}
