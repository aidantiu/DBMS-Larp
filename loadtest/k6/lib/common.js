// Shared helpers for the measured presets (role 06). Every preset:
//  - runs one constant-arrival-rate scenario per ladder rung, back to back, so
//    run-step.sh's planned-requests check holds (same scheme as smoke.js);
//  - records server-side latency from the API's Server-Timing `total` into
//    server_total_ms, the k6-side mirror of the Prometheus gate (ADR-0025);
//  - in Mode 1 (A0) aborts the ladder once errors pass 5% or p95 passes 10 s.
//
// Env from the runner: BASE_URL, MODE_OR_STEP (mode1..3 or A<n>[b]), RATE_LADDER, STAGE_DURATION.
// Optional: K6_DATA = absolute path to a JSON file of seed IDs (see data/fixture.json). Without it the
// scripts target JC's small fixture (db/fixtures/small.sql).
import http from 'k6/http';
import { check } from 'k6';
import { Trend, Counter } from 'k6/metrics';

export const ladder = (__ENV.RATE_LADDER || '10').split(',').map(Number);
export const hold = __ENV.STAGE_DURATION || '30s';
const rawMode = __ENV.MODE_OR_STEP || 'A0';
export const mode = rawMode.startsWith('mode') ? rawMode.slice(4) : rawMode; // API aliases are 1/2/3
export const step = { 1: 'A0', 2: 'A11', 3: 'A13' }[mode] || mode;
export const base = __ENV.BASE_URL || 'http://host-a:8080';
export const isMode1 = step === 'A0';
export const offsetPaging = ['A0', 'A1', 'A1b', 'A2'].includes(step);

const holdSecs = (hold.match(/(\d+)([hms])/g) || []).reduce(
  (t, p) => t + parseInt(p, 10) * { h: 3600, m: 60, s: 1 }[p.slice(-1)], 0);

// Relative paths in open() resolve from this file, so give K6_DATA as an absolute path.
export const data = JSON.parse(open(__ENV.K6_DATA || '../data/fixture.json'));
// POST /matches needs the server's #match-results channel; only these servers get matches.
export const matchServers = data.servers.filter((s) => s.match_results_channel);
if (!matchServers.length) throw new Error('K6_DATA has no server with match_results_channel');

export const serverTotal = new Trend('server_total_ms', true);
export const serverDB = new Trend('server_db_ms', true);
export const replays = new Counter('match_replays');

export const rungName = (rate, i) => `rung${i + 1}_${rate}rps`;

export function scenarios(extra = {}) {
  const out = {};
  ladder.forEach((rate, i) => {
    out[rungName(rate, i)] = {
      executor: 'constant-arrival-rate',
      rate,
      timeUnit: '1s',
      duration: hold,
      startTime: `${i * holdSecs}s`,
      preAllocatedVUs: Math.max(10, Math.ceil(rate / 5)),
      maxVUs: Math.max(50, rate * 2),
      ...extra,
    };
  });
  return out;
}

// Server-side SLO for the gated presets (ADR-0030): p95 < 200 ms and p99 < 400 ms.
export const SLO = { p95: 200, p99: 400 };

// k6 exports only these trend stats to the summary; the gate report needs p(99).
export const summaryTrendStats = ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'];

// thresholds builds the preset's pass criteria. serverP95 / serverP99 are server-side targets
// in ms (null: report only). Client-side latency is in the summary but never fails a run: the
// laptop-to-Host A round trip alone is ~38 ms (ADR-0025).
export function thresholds(serverP95, errorRate = 0.01, serverP99 = null) {
  const t = perRung();
  if (isMode1) {
    // Mode 1 runs the ladder until it breaks; the report reads the knee.
    t.http_req_failed = [{ threshold: 'rate<0.05', abortOnFail: true, delayAbortEval: '30s' }];
    t.http_req_duration = [{ threshold: 'p(95)<10000', abortOnFail: true, delayAbortEval: '30s' }];
    return t;
  }
  t.http_req_failed = [`rate<${errorRate}`];
  const server = [];
  if (serverP95 !== null) server.push(`p(95)<${serverP95}`);
  if (serverP99 !== null) server.push(`p(99)<${serverP99}`);
  if (server.length) t.server_total_ms = server;
  return t;
}

// perRung adds always-true thresholds on each rung's submetrics. k6 exports
// submetrics to the summary only when they carry a threshold, and the gate
// report (loadtest/gate-report.mjs) needs p95, errors and requests per rung.
function perRung() {
  const t = {};
  ladder.forEach((rate, i) => {
    const tag = `{scenario:${rungName(rate, i)}}`;
    t[`http_reqs${tag}`] = ['count>=0'];
    t[`http_req_failed${tag}`] = ['rate>=0'];
    t[`http_req_duration${tag}`] = ['p(95)>=0'];
    t[`server_total_ms${tag}`] = ['p(95)>=0', 'p(99)>=0'];
  });
  return t;
}

// k6 sends no Accept-Encoding by default; without it the API's gzip is skipped and the
// laptop's downlink caps throughput long before Host A does. k6 decompresses gzip itself.
export function headers(userId, more = {}) {
  return { 'X-User-Id': userId, 'X-DB-Mode': mode, 'Accept-Encoding': 'gzip', ...more };
}

// record parses Server-Timing ("db;dur=1.2, ..., queue;dur=0.5, total;dur=3.4") into the trends.
// The API's `total` starts after the Mode 1 semaphore, so the A0 queue wait is added back here.
export function record(res, route) {
  const st = res.headers['Server-Timing'] || '';
  const total = /total;dur=([\d.]+)/.exec(st);
  const queue = /queue;dur=([\d.]+)/.exec(st);
  const db = /db;dur=([\d.]+)/.exec(st);
  if (total) serverTotal.add(parseFloat(total[1]) + (queue ? parseFloat(queue[1]) : 0), { route });
  if (db) serverDB.add(parseFloat(db[1]), { route });
}

export function ok(res, route, codes = [200]) {
  record(res, route);
  return check(res, { [`${route} status`]: (r) => codes.includes(r.status) });
}

// Zipf pick over a list ordered hottest first (s = 1.1), so a few servers and
// channels get most traffic, like the seed's membership skew.
function zipfWeights(n, s = 1.1) {
  const w = [];
  let sum = 0;
  for (let i = 1; i <= n; i++) { sum += 1 / Math.pow(i, s); w.push(sum); }
  return w.map((x) => x / sum);
}
const cache = new Map();
export function zipf(list) {
  if (!cache.has(list.length)) cache.set(list.length, zipfWeights(list.length));
  const cdf = cache.get(list.length);
  const r = Math.random();
  let lo = 0, hi = cdf.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (cdf[mid] < r) lo = mid + 1; else hi = mid; }
  return list[lo];
}

export function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

// Chat lines for send_message, so a client watching a channel during a run sees players talking.
// Lengths stay near the old `k6 says gg <timestamp>` (about 25 characters), so write cost is unchanged.
const CHAT_LINES = [
  'gg wp everyone', 'anyone queueing ranked?', 'that baron steal was insane', 'need a jungler for flex',
  'who is playing tonight?', 'my mid lane is cursed', 'just hit diamond finally', 'drafting is so hard rn',
  'bot lane diff tbh', 'jg gap again lol', 'ff15 was the right call', 'one more game then sleep',
  'that teamfight was clean', 'ward your jungle pls', 'grubs or drake first?', 'new patch is wild',
  'support main reporting in', 'ez dub, nice ganks', 'lost to a 1v5 yasuo', 'top lane is an island',
  'smite fight lost again', 'clutch flash there', 'tower dove them twice', 'who picked teemo lmao',
  'peel for the adc pls', 'gg, close one', 'scaling comp won it', 'dragon soul secured',
  'lf duo, plat+', 'that ult was perfect', 'backdoor almost worked', 'nexus race ftw',
  'mid open?', 'gank top at 3 pls', 'triple kill nice', 'down 4k gold, gg', 'what a comeback',
  'farming sim today', 'elder decides it', 'remake? afk jungle',
];
export function chatLine() {
  return pick(CHAT_LINES);
}

// pickDistinct returns n different elements (n <= list.length).
export function pickDistinct(list, n) {
  const idx = new Set();
  while (idx.size < n) idx.add(Math.floor(Math.random() * list.length));
  return [...idx].map((i) => list[i]);
}

export function http_get(url, userId, route) {
  return http.get(url, { headers: headers(userId), tags: { route } });
}

export function http_post(url, body, userId, route, extra = {}) {
  return http.post(url, JSON.stringify(body), {
    headers: headers(userId, { 'Content-Type': 'application/json', ...extra }),
    tags: { route },
  });
}

let keySeq = 0;
// matchBody picks ten distinct members of server and returns [body, idempotencyKey].
export function matchBody(server) {
  const ten = pickDistinct(server.users, 10);
  const body = {
    server_id: server.id,
    teams: [ten.slice(0, 5), ten.slice(5)],
    winner: Math.random() < 0.5 ? 1 : 2,
  };
  keySeq += 1;
  return [body, `k6-${__VU}-${keySeq}-${Date.now()}`];
}
