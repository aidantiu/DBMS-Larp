import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { dashboardByUid, InterpolationError, resolveQuery } from '../src/features/monitoring/dashboards.ts';

// Read-only, same-origin monitoring routes for /admin/metrics, served by the Vite dev and
// preview servers until the ADR-0027 gateway implements the same contract
// (api/frontend-gateway.openapi.yaml). The browser names a registry query; this side builds
// the PromQL, so no arbitrary query, path or upstream reaches Prometheus. Credentials and the
// Prometheus address come only from server-side environment, never from a VITE_ variable.

export interface Upstream {
  /** Prometheus HTTP API root (the part before /api/v1). */
  base: string;
  headers: Record<string, string>;
  via: 'prometheus' | 'grafana';
}

type Env = Readonly<Record<string, string | undefined>>;

/**
 * PROMETHEUS_URL (direct, e.g. a `kubectl port-forward`) wins; otherwise GRAFANA_URL plus a
 * Viewer GRAFANA_TOKEN reach Prometheus through Grafana's datasource proxy (uid `prometheus`),
 * exactly as loadtest/run-step.sh does.
 */
export function upstreamFromEnv(env: Env): Upstream | null {
  const prometheus = env.PROMETHEUS_URL?.trim();
  if (prometheus) return { base: prometheus.replace(/\/+$/, ''), headers: {}, via: 'prometheus' };
  const grafana = env.GRAFANA_URL?.trim();
  const token = env.GRAFANA_TOKEN?.trim();
  if (grafana && token) {
    return { base: `${grafana.replace(/\/+$/, '')}/api/datasources/proxy/uid/prometheus`, headers: { Authorization: `Bearer ${token}` }, via: 'grafana' };
  }
  return null;
}

export interface MonitoringResult { status: number; body: unknown }

const MAX_RANGE_SECONDS = 7 * 24 * 3600;
const MAX_POINTS = 11_000; // Prometheus' own per-series limit for query_range
const MAX_VALUES = 100;
const TIMEOUT_MS = 15_000;
const fail = (status: number, error: string): MonitoringResult => ({ status, body: { status: 'error', error } });

class Rejected extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function variableValues(params: URLSearchParams): Record<string, string[]> {
  const values: Record<string, string[]> = {};
  for (const [key, value] of params) {
    if (!key.startsWith('var-')) continue;
    if (value.length === 0 || value.length > 200 || /[\u0000-\u001f]/.test(value)) throw new Rejected(400, `Invalid value for ${key}.`);
    const list = values[key.slice(4)] ??= [];
    list.push(value);
    if (list.length > MAX_VALUES) throw new Rejected(400, `Too many values for ${key}.`);
  }
  return values;
}

function timeRange(params: URLSearchParams): { start: number; end: number } {
  const start = Number(params.get('start'));
  const end = Number(params.get('end'));
  if (!params.get('start') || !params.get('end') || !Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end <= start) {
    throw new Rejected(400, 'start and end must be unix seconds with end after start.');
  }
  if (end - start > MAX_RANGE_SECONDS) throw new Rejected(400, 'The time range is limited to 7 days.');
  return { start, end };
}

async function forward(upstream: Upstream, path: string, query: URLSearchParams, fetchImpl: typeof fetch): Promise<MonitoringResult> {
  let response: Response;
  try {
    response = await fetchImpl(`${upstream.base}${path}?${query}`, {
      headers: { Accept: 'application/json', ...upstream.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') return fail(504, 'Prometheus did not answer in time.');
    return fail(502, `Prometheus is unreachable through ${upstream.via === 'grafana' ? 'the Grafana datasource proxy' : 'PROMETHEUS_URL'}.`);
  }
  if (response.status === 401 || response.status === 403) {
    return fail(502, `The ${upstream.via === 'grafana' ? 'Grafana token' : 'Prometheus endpoint'} was rejected (${response.status}).`);
  }
  const text = await response.text();
  try {
    return { status: response.status, body: JSON.parse(text) };
  } catch {
    return fail(502, `Prometheus answered ${response.status} without JSON.`);
  }
}

/**
 * GET /monitoring/query?dashboard&panel&ref&start&end&step&var-<name>=…
 * GET /monitoring/labels/<variable>?dashboard&start&end
 * Returns null for any other path so the caller can fall through.
 */
export async function handleMonitoring(
  method: string, url: URL, headers: Readonly<Record<string, string | string[] | undefined>>,
  upstream: Upstream | null, fetchImpl: typeof fetch = fetch,
): Promise<MonitoringResult | null> {
  if (!url.pathname.startsWith('/monitoring/')) return null;
  try {
    const request = upstreamRequest(method, url, headers);
    if (!upstream) {
      return fail(503, 'Monitoring is not configured on this server. Set PROMETHEUS_URL, or GRAFANA_URL and GRAFANA_TOKEN, and restart it.');
    }
    return await forward(upstream, request.path, request.query, fetchImpl);
  } catch (error) {
    if (error instanceof Rejected) return fail(error.status, error.message);
    if (error instanceof InterpolationError) return fail(400, error.message);
    throw error;
  }
}

/** Validates a browser request and maps it to one fixed Prometheus API call. */
function upstreamRequest(method: string, url: URL, headers: Readonly<Record<string, string | string[] | undefined>>): { path: string; query: URLSearchParams } {
  if (method !== 'GET') throw new Rejected(405, 'Monitoring routes are read-only.');
  // Fetch Metadata: only same-origin page requests (or direct navigation) may read data.
  const site = headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') throw new Rejected(403, 'Cross-site monitoring requests are refused.');
  const params = url.searchParams;
  const dashboard = dashboardByUid(params.get('dashboard'));
  if (!dashboard) throw new Rejected(404, 'Unknown dashboard.');
  const { start, end } = timeRange(params);

  const labels = /^\/monitoring\/labels\/([A-Za-z_]\w*)$/.exec(url.pathname);
  if (labels) {
    const variable = dashboard.variables.find(candidate => candidate.name === labels[1]);
    if (!variable) throw new Rejected(404, 'Unknown dashboard variable.');
    return { path: `/api/v1/label/${variable.labelName}/values`, query: new URLSearchParams({ 'match[]': variable.match, start: String(start), end: String(end) }) };
  }
  if (url.pathname !== '/monitoring/query') throw new Rejected(404, 'Unknown monitoring route.');

  const resolved = resolveQuery(dashboard.uid, Number(params.get('panel')), params.get('ref') ?? '', variableValues(params));
  if (resolved.instant) return { path: '/api/v1/query', query: new URLSearchParams({ query: resolved.expr, time: String(end) }) };
  const step = Number(params.get('step'));
  if (!Number.isFinite(step) || step < 1) throw new Rejected(400, 'step must be at least 1 second.');
  if ((end - start) / step > MAX_POINTS) throw new Rejected(400, 'Too many points: raise step or shorten the range.');
  return { path: '/api/v1/query_range', query: new URLSearchParams({ query: resolved.expr, start: String(start), end: String(end), step: String(step) }) };
}

function middleware(upstream: Upstream | null) {
  return (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    handleMonitoring(req.method ?? 'GET', url, req.headers, upstream).then(result => {
      if (!result) return next();
      res.statusCode = result.status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(result.body));
    }, next);
  };
}

/** Serves the monitoring routes from `vite` and `vite preview`. */
export function monitoringProxy(env: Env): Plugin {
  const upstream = upstreamFromEnv(env);
  return {
    name: 'dbms-monitoring-proxy',
    configureServer(server) { server.middlewares.use(middleware(upstream)); },
    configurePreviewServer(server) { server.middlewares.use(middleware(upstream)); },
  };
}
