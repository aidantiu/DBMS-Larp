import { ApiError } from '../../lib/http';
import { ALL, type VariableValues } from './dashboards';

// Same-origin monitoring routes (server/monitoringProxy.ts, gateway OpenAPI). The browser
// names a registry query; the server holds the Prometheus address and any Grafana token.

export interface Series {
  labels: Record<string, string>;
  /** [unix seconds, value]; NaN marks a non-finite sample. */
  points: [number, number][];
}

export interface QueryArgs {
  dashboard: string;
  panel: number;
  refId: string;
  values: VariableValues;
  start: number;
  end: number;
  step: number;
}

async function readJson(response: Response): Promise<unknown> {
  const body: unknown = (response.headers.get('content-type') ?? '').includes('application/json') ? await response.json() : null;
  if (!response.ok) {
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error : `${response.status} ${response.statusText || 'Monitoring request failed'}`;
    throw new ApiError(response.status, message, body);
  }
  if (body === null) throw new ApiError(response.status, 'Expected a JSON monitoring response, not a page or proxy fallback.');
  return body;
}

function get(path: string, params: URLSearchParams, signal?: AbortSignal) {
  return fetch(`${path}?${params}`, { credentials: 'same-origin', cache: 'no-store', signal, headers: { Accept: 'application/json' } }).then(readJson);
}

function appendValues(params: URLSearchParams, values: VariableValues) {
  for (const [name, selected] of Object.entries(values)) {
    for (const value of selected.length ? selected : [ALL]) params.append(`var-${name}`, value);
  }
}

/** Prometheus HTTP API `data` (https://prometheus.io/docs/prometheus/latest/querying/api/). */
type PromSample = [number, string];
type PromData =
  | { resultType: 'matrix'; result: { metric: Record<string, string>; values: PromSample[] }[] }
  | { resultType: 'vector'; result: { metric: Record<string, string>; value: PromSample }[] }
  | { resultType: 'scalar'; result: PromSample };

function promData(body: unknown): PromData {
  if (typeof body !== 'object' || body === null || !('data' in body) || typeof body.data !== 'object' || body.data === null
    || !('resultType' in body.data) || !['matrix', 'vector', 'scalar'].includes(String(body.data.resultType))) {
    throw new Error('Prometheus answered without a supported result.');
  }
  // The gateway passes Prometheus' own answer through; the result type is checked above.
  return body.data as PromData;
}

/** Prometheus sends sample values as strings ("NaN" and "+Inf" included). */
function sample([time, value]: PromSample): [number, number] {
  return [time, Number(value)];
}

/** Prometheus `data` of a query or query_range answer, as series. */
export function toSeries(body: unknown): Series[] {
  const data = promData(body);
  switch (data.resultType) {
    case 'matrix': return data.result.map(item => ({ labels: item.metric, points: item.values.map(sample) }));
    case 'vector': return data.result.map(item => ({ labels: item.metric, points: [sample(item.value)] }));
    case 'scalar': return [{ labels: {}, points: [sample(data.result)] }];
  }
}

export async function queryTarget(args: QueryArgs, signal?: AbortSignal): Promise<Series[]> {
  const params = new URLSearchParams({
    dashboard: args.dashboard, panel: String(args.panel), ref: args.refId,
    start: String(args.start), end: String(args.end), step: String(args.step),
  });
  appendValues(params, args.values);
  return toSeries(await get('/monitoring/query', params, signal));
}

export async function variableValues(dashboard: string, variable: string, start: number, end: number, signal?: AbortSignal): Promise<string[]> {
  const body = await get(`/monitoring/labels/${encodeURIComponent(variable)}`, new URLSearchParams({ dashboard, start: String(start), end: String(end) }), signal);
  const values = typeof body === 'object' && body !== null && 'data' in body ? body.data : undefined;
  if (!Array.isArray(values) || !values.every(value => typeof value === 'string')) throw new Error('Prometheus answered without label values.');
  return values.sort((a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }));
}
