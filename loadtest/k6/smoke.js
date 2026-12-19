// Pipeline smoke preset: proves runner -> k6 -> go-api -> results works end to end at low rates.
// Not a benchmark scenario; Daniel's presets (#19) replace it for measured runs.
//
//   loadtest/run-step.sh A0 --preset smoke --ladder 10,20 --duration 30s
//
// Env from the runner: BASE_URL, MODE_OR_STEP (mode1..3 or A<n>[b]), RATE_LADDER (e.g. 10,20), STAGE_DURATION (e.g. 30s).
import http from 'k6/http';
import { check } from 'k6';

const ladder = (__ENV.RATE_LADDER || '10').split(',').map(Number);
const hold = __ENV.STAGE_DURATION || '30s';
const raw = __ENV.MODE_OR_STEP || 'A0';
const mode = raw.startsWith('mode') ? raw.slice(4) : raw; // the API's X-DB-Mode aliases are 1/2/3
const base = __ENV.BASE_URL || 'http://host-a:8080';
const holdSecs = (hold.match(/(\d+)([hms])/g) || []).reduce(
  (t, p) => t + parseInt(p, 10) * { h: 3600, m: 60, s: 1 }[p.slice(-1)], 0);

// One constant-arrival-rate scenario per rung, back to back: each rung holds its rate for the whole hold,
// which is what run-step.sh's 95%-of-planned-requests check assumes (a ramping executor sends fewer).
const scenarios = {};
ladder.forEach((rate, i) => {
  scenarios[`rung${i + 1}_${rate}rps`] = {
    executor: 'constant-arrival-rate',
    rate,
    timeUnit: '1s',
    duration: hold,
    startTime: `${i * holdSecs}s`,
    preAllocatedVUs: Math.max(10, Math.ceil(rate / 10)),
    maxVUs: Math.max(50, rate),
  };
});

export const options = {
  scenarios,
  // Client-side latency includes the laptop-to-Host-A round trip (~70 ms over Tailscale), so it is not the
  // gate: the gate is server-side p95 from Prometheus (ADR-0025). Fail only on errors here.
  thresholds: {
    http_req_failed: ['rate<0.01'],
  },
};

const headers = { 'X-User-Id': '1789000000000000003', 'X-DB-Mode': mode, 'Accept-Encoding': 'gzip' };

export default function () {
  const r = Math.random();
  let res;
  if (r < 0.7) {
    res = http.get(`${base}/channels/1001/messages?limit=50`, { headers, tags: { route: 'list_messages' } });
  } else if (r < 0.9) {
    res = http.get(`${base}/servers/1/channels`, { headers, tags: { route: 'list_channels' } });
  } else {
    res = http.get(`${base}/servers/1/search?q=baron&limit=20`, { headers, tags: { route: 'search' } });
  }
  check(res, { 'status 200': (x) => x.status === 200 });
}
