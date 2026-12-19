import { createHmac, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import type { Plugin } from 'vite';
import { DEMO_PRESETS, isDemoMode, isSwitchMode } from '../src/features/demo/presets.ts';
import { HostSwitch, hostAFromEnv, otherHostAUsers, sshRestore } from './hostSwitch.ts';

// Fixed-route runner control for the /demo page (#58), served by the Vite dev and preview
// servers on Aidan's laptop; the gateway serves the same routes on the public site (gateway/demo.go). The browser chooses one of
// the two rehearsed presets by mode; this side builds the runner body and signs it with the
// runner's three-header HMAC (loadtest/runner/README.md). The key never leaves this process.
// Only loopback clients on a loopback Host may use these routes, so `vite preview --host
// <tailscale-ip>` can share /admin/metrics without exposing load-test control.

type Env = Readonly<Record<string, string | undefined>>;
type Headers = Readonly<Record<string, string | string[] | undefined>>;

export interface Runner { url: string; key: string }

export function runnerFromEnv(env: Env): Runner | null {
  const key = env.K6_RUNNER_HMAC_KEY?.trim();
  if (!key) return null;
  return { url: (env.RUNNER_URL?.trim() || 'http://localhost:7070').replace(/\/+$/, ''), key };
}

/** The runner's signature over `timestamp \n nonce \n METHOD \n path \n body`. */
export function signRunner(key: string, method: string, path: string, body: string, timestamp: number, nonce: string): Record<string, string> {
  const ts = String(timestamp);
  const signature = createHmac('sha256', key).update(`${ts}\n${nonce}\n${method}\n${path}\n${body}`).digest('hex');
  return { 'X-Timestamp': ts, 'X-Nonce': nonce, 'X-Signature': `sha256=${signature}` };
}

export type DemoResult =
  | { status: number; body: unknown }
  | { status: number; stream: ReadableStream<Uint8Array> };

const TIMEOUT_MS = 15_000;
const MAX_BODY = 1024;
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const LOOPBACK_ADDRESSES: Record<string, true> = { '127.0.0.1': true, '::1': true, '::ffff:127.0.0.1': true };
const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const fail = (status: number, error: string): DemoResult => ({ status, body: { error } });

class Rejected extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const header = (headers: Headers, name: string) => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/** Loopback client, loopback Host (no DNS rebinding), same-origin fetch; POSTs need a matching Origin. */
function guard(method: string, headers: Headers, remoteAddress: string | undefined) {
  if (!remoteAddress || !Object.hasOwn(LOOPBACK_ADDRESSES, remoteAddress)) throw new Rejected(403, 'Load-test control is only available on this laptop (loopback).');
  const host = header(headers, 'host') ?? '';
  if (!LOOPBACK_HOST.test(host)) throw new Rejected(403, 'Open the demo through localhost or 127.0.0.1.');
  const site = header(headers, 'sec-fetch-site');
  if (site !== undefined && site !== 'same-origin' && !(method === 'GET' && site === 'none')) throw new Rejected(403, 'Cross-site demo requests are refused.');
  if (method === 'POST') {
    if (header(headers, 'origin') !== `http://${host}`) throw new Rejected(403, 'POST requests need this page as their Origin.');
    if (!(header(headers, 'content-type') ?? '').startsWith('application/json')) throw new Rejected(415, 'Send JSON.');
  }
}

async function call(runner: Runner, method: 'GET' | 'POST', path: string, body: string, fetchImpl: typeof fetch, stream = false): Promise<Response> {
  const signed = signRunner(runner.key, method, path, body, Math.floor(Date.now() / 1000), randomBytes(16).toString('hex'));
  try {
    return await fetchImpl(`${runner.url}${path}`, {
      method,
      headers: { ...signed, Accept: stream ? 'text/event-stream' : 'application/json', ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
      body: method === 'POST' ? body : undefined,
      // A stream lasts the whole run; only plain requests time out.
      signal: stream ? undefined : AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') throw new Rejected(504, 'The k6 runner did not answer in time.');
    throw new Rejected(502, `The k6 runner is unreachable at ${runner.url}. Start it with \`go run .\` in loadtest/runner.`);
  }
}

async function json(response: Response): Promise<DemoResult> {
  const text = await response.text();
  if (response.status === 401) return fail(502, 'The runner rejected the signature: K6_RUNNER_HMAC_KEY differs from the runner\'s key.');
  try {
    return { status: response.status, body: JSON.parse(text) };
  } catch {
    return fail(502, `The runner answered ${response.status} without JSON.`);
  }
}

/**
 * GET  /demo-runner/config
 * POST /demo-runner/runs              {"mode":"1"|"2"}: with a Host A switch, 202 and the switch state
 * GET  /demo-runner/switch            restore → warm-up → ladder progress (#64)
 * GET  /demo-runner/runs/{id}
 * GET  /demo-runner/runs/{id}/stream  (SSE, passed through unbuffered)
 * POST /demo-runner/runs/{id}/cancel
 * Returns null for any other path so the caller can fall through.
 */
export async function handleDemo(
  method: string, url: URL, headers: Headers, remoteAddress: string | undefined, body: string,
  runner: Runner | null, fetchImpl: typeof fetch = fetch, hostSwitch: HostSwitch | null = null,
): Promise<DemoResult | null> {
  if (!url.pathname.startsWith('/demo-runner/')) return null;
  try {
    guard(method, headers, remoteAddress);
    if (url.pathname === '/demo-runner/config') {
      if (method !== 'GET') throw new Rejected(405, 'Read-only route.');
      return { status: 200, body: { runner_configured: runner !== null, db_switch: runner !== null && hostSwitch !== null } };
    }
    if (!runner) return fail(503, 'Load-test control is not configured. Set K6_RUNNER_HMAC_KEY (and RUNNER_URL if not localhost:7070) in loadtest/.env or web/.env.local, and restart.');

    if (url.pathname === '/demo-runner/runs') {
      if (method !== 'POST') throw new Rejected(405, 'Use POST to start a run.');
      let mode: unknown;
      try { mode = (JSON.parse(body) as { mode?: unknown }).mode; } catch { throw new Rejected(400, 'Send {"mode":"1"}, {"mode":"2"} or {"mode":"A<step>"}.'); }
      if (!isDemoMode(mode)) throw new Rejected(400, 'mode must be "1", "2" or an ablation step such as "A4".');
      // Only Before / After have a snapshot to restore; steps start at once on the current database.
      if (hostSwitch && isSwitchMode(mode)) return await hostSwitch.begin(mode);
      return await json(await call(runner, 'POST', '/runs', JSON.stringify(DEMO_PRESETS[mode].request), fetchImpl));
    }

    if (url.pathname === '/demo-runner/switch') {
      if (method !== 'GET') throw new Rejected(405, 'Read-only route.');
      if (!hostSwitch) throw new Rejected(404, 'The Host A database switch is off (DEMO_DB_SWITCH=off).');
      return { status: 200, body: hostSwitch.current() };
    }

    const match = /^\/demo-runner\/runs\/([^/]+)(\/stream|\/cancel)?$/.exec(url.pathname);
    if (!match) throw new Rejected(404, 'Unknown demo route.');
    const id = decodeURIComponent(match[1]);
    if (!RUN_ID.test(id)) throw new Rejected(400, 'Invalid run ID.');
    const path = `/runs/${id}${match[2] ?? ''}`;
    if (match[2] === '/cancel') {
      if (method !== 'POST') throw new Rejected(405, 'Use POST to cancel a run.');
      return await json(await call(runner, 'POST', path, '', fetchImpl));
    }
    if (method !== 'GET') throw new Rejected(405, 'Read-only route.');
    if (!match[2]) return await json(await call(runner, 'GET', path, '', fetchImpl));
    const response = await call(runner, 'GET', path, '', fetchImpl, true);
    if (!response.ok || !response.body || !(response.headers.get('content-type') ?? '').includes('text/event-stream')) return await json(response);
    return { status: 200, stream: response.body };
  } catch (error) {
    if (error instanceof Rejected) return fail(error.status, error.message);
    throw error;
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  if (req.method !== 'POST') return Promise.resolve('');
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  let size = 0;
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_BODY) { reject(new Rejected(413, 'Request body too large.')); req.destroy(); return; }
    chunks.push(chunk);
  });
  req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  req.on('error', reject);
  return promise;
}

function middleware(runner: Runner | null, hostSwitch: HostSwitch | null) {
  return (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith('/demo-runner/')) { next(); return; }
    readBody(req)
      .then(body => handleDemo(req.method ?? 'GET', url, req.headers, req.socket.remoteAddress, body, runner, fetch, hostSwitch))
      .catch((error: unknown) => {
        if (error instanceof Rejected) return fail(error.status, error.message);
        throw error;
      })
      .then(result => {
        if (!result) return next();
        res.statusCode = result.status;
        res.setHeader('Cache-Control', 'no-store');
        if ('stream' in result) {
          res.setHeader('Content-Type', 'text/event-stream');
          res.setHeader('X-Accel-Buffering', 'no');
          res.flushHeaders();
          const upstream = Readable.fromWeb(result.stream as WebReadableStream<Uint8Array>);
          // Closing the page closes the upstream stream; the run itself keeps going.
          res.on('close', () => upstream.destroy());
          upstream.on('error', () => res.end());
          upstream.pipe(res);
          return;
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(result.body));
      }, next);
  };
}

/** Serves the demo runner routes from `vite` and `vite preview`. */
export function demoRunner(env: Env): Plugin {
  const runner = runnerFromEnv(env);
  const host = hostAFromEnv(env);
  const hostSwitch = runner && host ? new HostSwitch({
    restore: sshRestore(host),
    busy: otherHostAUsers,
    startRun: async body => await json(await call(runner, 'POST', '/runs', JSON.stringify(body), fetch)) as { status: number; body: unknown },
    getRun: async id => await json(await call(runner, 'GET', `/runs/${id}`, '', fetch)) as { status: number; body: unknown },
    sleep: ms => sleep(ms),
  }) : null;
  return {
    name: 'dbms-demo-runner',
    configureServer(server) { server.middlewares.use(middleware(runner, hostSwitch)); },
    configurePreviewServer(server) { server.middlewares.use(middleware(runner, hostSwitch)); },
  };
}
