import { describe, expect, it } from 'vitest';
import { handleMonitoring, upstreamFromEnv, type Upstream } from './monitoringProxy';

const grafana = upstreamFromEnv({ GRAFANA_URL: 'http://grafana.test:30300/', GRAFANA_TOKEN: 'viewer-token' })!;
const start = 1_766_000_000;
const end = start + 1800;

function recorder(status = 200, body: unknown = { status: 'success', data: { resultType: 'matrix', result: [] } }) {
  const calls: { url: URL; headers: Record<string, string> }[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    calls.push({ url: new URL(String(input)), headers: init?.headers as Record<string, string> });
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

function request(path: string, upstream: Upstream | null, fetchImpl: typeof fetch, headers: Record<string, string> = { 'sec-fetch-site': 'same-origin' }, method = 'GET') {
  return handleMonitoring(method, new URL(path, 'http://127.0.0.1:5173'), headers, upstream, fetchImpl);
}

describe('monitoring proxy', () => {
  it('runs only the registry PromQL, with variables escaped, through the Grafana datasource proxy', async () => {
    const { calls, fetchImpl } = recorder();
    const route = 'GET /x"}) or vector(1) #';
    const result = await request(`/monitoring/query?dashboard=dbms-host-a&panel=3&ref=A&start=${start}&end=${end}&step=15`
      + `&var-mode=2&var-route=${encodeURIComponent(route)}&query=${encodeURIComponent('up')}`, grafana, fetchImpl);
    expect(result?.status).toBe(200);
    expect(calls).toHaveLength(1);
    const { url, headers } = calls[0];
    expect(url.origin + url.pathname).toBe('http://grafana.test:30300/api/datasources/proxy/uid/prometheus/api/v1/query_range');
    expect(headers.Authorization).toBe('Bearer viewer-token');
    expect(url.searchParams.get('query')).toBe(
      'sum(rate(http_request_duration_seconds_count{job="dbms-api",mode=~"2",step=~".*",route=~"GET /x\\"\\\\}\\\\) or vector\\\\(1\\\\) #"}[1m]))');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ start: String(start), end: String(end), step: '15' });
  });

  it('sends instant table panels to /api/v1/query and label variables to the label API', async () => {
    const { calls, fetchImpl } = recorder();
    await request(`/monitoring/query?dashboard=dbms-host-a&panel=20&ref=A&start=${start}&end=${end}&step=15`, grafana, fetchImpl);
    await request(`/monitoring/labels/step?dashboard=dbms-host-a&start=${start}&end=${end}`, grafana, fetchImpl);
    expect(calls[0].url.pathname).toMatch(/\/api\/v1\/query$/);
    expect(calls[0].url.searchParams.get('time')).toBe(String(end));
    expect(calls[1].url.pathname).toMatch(/\/api\/v1\/label\/step\/values$/);
    expect(calls[1].url.searchParams.get('match[]')).toBe('http_request_duration_seconds_count{job="dbms-api"}');
  });

  it('rejects requests outside the registry and limits without calling Prometheus', async () => {
    const { calls, fetchImpl } = recorder();
    const cases: [string, number, Record<string, string>?, string?][] = [
      [`/monitoring/query?dashboard=dbms-host-a&panel=999&ref=A&start=${start}&end=${end}&step=15`, 400],
      [`/monitoring/query?dashboard=other&panel=3&ref=A&start=${start}&end=${end}&step=15`, 404],
      [`/monitoring/labels/job?dashboard=dbms-host-a&start=${start}&end=${end}`, 404],
      [`/monitoring/api/v1/query?dashboard=dbms-host-a&start=${start}&end=${end}`, 404],
      // A repeated exact-match panel needs exactly one step.
      [`/monitoring/query?dashboard=dbms-host-a&panel=26&ref=A&start=${start}&end=${end}&step=15`, 400],
      [`/monitoring/query?dashboard=dbms-host-a&panel=3&ref=A&start=${start}&end=${end}&step=0.01`, 400],
      [`/monitoring/query?dashboard=dbms-host-a&panel=3&ref=A&start=${start}&end=${start + 8 * 86400}&step=600`, 400],
      [`/monitoring/query?dashboard=dbms-host-a&panel=3&ref=A&start=${start}&end=${end}&step=15`, 403, { 'sec-fetch-site': 'cross-site' }],
      [`/monitoring/query?dashboard=dbms-host-a&panel=3&ref=A&start=${start}&end=${end}&step=15`, 405, {}, 'POST'],
    ];
    for (const [path, status, headers, method] of cases) {
      expect((await request(path, grafana, fetchImpl, headers, method))?.status, path).toBe(status);
    }
    expect(calls).toHaveLength(0);
  });

  it('reports a missing upstream and rejected credentials without leaking them', async () => {
    const { fetchImpl } = recorder(401, { message: 'invalid API key' });
    const path = `/monitoring/query?dashboard=dbms-host-a&panel=3&ref=A&start=${start}&end=${end}&step=15`;
    expect((await request(path, null, fetchImpl))?.status).toBe(503);
    const rejected = await request(path, grafana, fetchImpl);
    expect(rejected?.status).toBe(502);
    expect(JSON.stringify(rejected?.body)).not.toContain('viewer-token');
    expect(await request('/session', grafana, fetchImpl)).toBeNull();
  });

  it('prefers a direct PROMETHEUS_URL and needs both Grafana settings otherwise', () => {
    expect(upstreamFromEnv({ PROMETHEUS_URL: 'http://127.0.0.1:9090/', GRAFANA_URL: 'http://g', GRAFANA_TOKEN: 't' }))
      .toEqual({ base: 'http://127.0.0.1:9090', headers: {}, via: 'prometheus' });
    expect(upstreamFromEnv({ GRAFANA_URL: 'http://g' })).toBeNull();
  });
});
