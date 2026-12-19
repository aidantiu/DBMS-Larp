import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { handleDemo, runnerFromEnv, type Runner } from './demoRunner';

const runner: Runner = { url: 'http://runner.test:7070', key: 'k' };
const page = { host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' };
const url = (path: string) => new URL(path, 'http://127.0.0.1:5173');

function fakeRunner(status = 201, body: unknown = { id: '20261219T090000Z-abcdef' }) {
  return vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

describe('demo runner proxy', () => {
  it('sends the fixed preset for the chosen mode, signed over the exact bytes and path', async () => {
    const fetchImpl = fakeRunner();
    const result = await handleDemo('POST', url('/demo-runner/runs'), page, '127.0.0.1', '{"mode":"1"}', runner, fetchImpl);
    expect(result).toEqual({ status: 201, body: { id: '20261219T090000Z-abcdef' } });
    const [target, init] = fetchImpl.mock.calls[0];
    expect(target).toBe('http://runner.test:7070/runs');
    const body = String(init?.body);
    expect(JSON.parse(body)).toEqual({ preset: 'mixed-traffic', mode_or_step: 'mode1', rate_ladder: [25, 50, 100, 200], duration: '30s' });
    const headers = init?.headers as Record<string, string>;
    expect(headers['X-Nonce']).toMatch(/^[0-9a-f]{32}$/);
    const expected = createHmac('sha256', 'k').update(`${headers['X-Timestamp']}\n${headers['X-Nonce']}\nPOST\n/runs\n${body}`).digest('hex');
    expect(headers['X-Signature']).toBe(`sha256=${expected}`);
  });

  it('uses a fresh nonce per request', async () => {
    const fetchImpl = fakeRunner(200, { id: 'x' });
    await handleDemo('GET', url('/demo-runner/runs/abc'), page, '127.0.0.1', '', runner, fetchImpl);
    await handleDemo('GET', url('/demo-runner/runs/abc'), page, '127.0.0.1', '', runner, fetchImpl);
    const nonces = fetchImpl.mock.calls.map(([, init]) => (init?.headers as Record<string, string>)['X-Nonce']);
    expect(nonces[0]).not.toBe(nonces[1]);
  });

  it('passes the runner 409 and its active run ID through', async () => {
    const result = await handleDemo('POST', url('/demo-runner/runs'), page, '127.0.0.1', '{"mode":"2"}', runner, fakeRunner(409, { error: 'a run is already active', id: 'busy-1' }));
    expect(result).toEqual({ status: 409, body: { error: 'a run is already active', id: 'busy-1' } });
  });

  it('forwards cancel as a signed POST with an empty body', async () => {
    const fetchImpl = fakeRunner(202, { id: 'abc', status: 'running' });
    await handleDemo('POST', url('/demo-runner/runs/abc/cancel'), page, '127.0.0.1', '{}', runner, fetchImpl);
    const [target, init] = fetchImpl.mock.calls[0];
    expect(target).toBe('http://runner.test:7070/runs/abc/cancel');
    expect(init?.body).toBe('');
  });

  it.each([
    ['a tailnet client', 'POST', page, '100.114.166.18', 403],
    ['a rebound Host', 'POST', { ...page, host: 'evil.test:5173', origin: 'http://evil.test:5173' }, '127.0.0.1', 403],
    ['a cross-site page', 'POST', { ...page, 'sec-fetch-site': 'cross-site' }, '127.0.0.1', 403],
    ['a POST without Origin', 'POST', { ...page, origin: undefined }, '127.0.0.1', 403],
    ['a form POST', 'POST', { ...page, 'content-type': 'text/plain' }, '127.0.0.1', 415],
  ] as const)('refuses %s without calling the runner', async (_, method, headers, remote, status) => {
    const fetchImpl = fakeRunner();
    const result = await handleDemo(method, url('/demo-runner/runs'), headers, remote, '{"mode":"2"}', runner, fetchImpl);
    expect(result?.status).toBe(status);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('starts an ablation step at once on the runner even when the Host A switch is on', async () => {
    const fetchImpl = fakeRunner();
    const begin = vi.fn();
    const result = await handleDemo('POST', url('/demo-runner/runs'), page, '127.0.0.1', '{"mode":"A4"}', runner, fetchImpl, { begin } as never);
    expect(result).toEqual({ status: 201, body: { id: '20261219T090000Z-abcdef' } });
    expect(begin).not.toHaveBeenCalled();
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body))).toEqual({ preset: 'mixed-traffic', mode_or_step: 'A4', rate_ladder: [100, 200, 400, 600, 800, 1000], duration: '30s' });
  });

  it('accepts only known modes and well-formed run IDs', async () => {
    const fetchImpl = fakeRunner();
    for (const body of ['{"mode":"3"}', '{"mode":"A0"}', '{"mode":"A9"}', '{"mode":"toString"}', '{"preset":"smoke"}', 'not json']) {
      expect((await handleDemo('POST', url('/demo-runner/runs'), page, '127.0.0.1', body, runner, fetchImpl))?.status).toBe(400);
    }
    expect((await handleDemo('GET', url('/demo-runner/runs/..%2Fx'), page, '127.0.0.1', '', runner, fetchImpl))?.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports a missing key as unconfigured and a wrong key as a 502', async () => {
    expect(runnerFromEnv({ RUNNER_URL: 'http://x' })).toBeNull();
    expect(await handleDemo('GET', url('/demo-runner/config'), page, '127.0.0.1', '', null)).toEqual({ status: 200, body: { runner_configured: false, db_switch: false } });
    expect((await handleDemo('POST', url('/demo-runner/runs'), page, '127.0.0.1', '{"mode":"2"}', null))?.status).toBe(503);
    const wrongKey = await handleDemo('GET', url('/demo-runner/runs/abc'), page, '127.0.0.1', '', runner, fakeRunner(401, { error: 'unauthorized' }));
    expect(wrongKey?.status).toBe(502);
  });
});
