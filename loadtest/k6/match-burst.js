// Match Burst preset: 200 matches/s, ten players each, Zipf-skewed servers.
// Target p95 < 250 ms (server side), zero deadlocks (read pg_stat_database.deadlocks
// from the Prometheus snapshot), errors < 1%.
//
// 1% of iterations resend an earlier match with the same Idempotency-Key, which must
// return 200 with the original result and no second rating change.
//
//   loadtest/run-step.sh mode2 --preset match-burst --ladder 200 --duration 5m
import { check } from 'k6';
import { base, matchServers, scenarios, thresholds, summaryTrendStats, zipf, ok, replays, http_post, matchBody } from './lib/common.js';

export const options = {
  scenarios: scenarios(),
  summaryTrendStats,
  thresholds: { ...thresholds(250), 'checks{route:match_retry}': ['rate>0.99'] },
};

let last = null; // this VU's previous committed match

export default function () {
  if (last && Math.random() < 0.01) {
    const res = http_post(`${base}/matches`, last.body, last.user, 'match_retry', { 'Idempotency-Key': last.key });
    ok(res, 'match_retry');
    check(res, { 'retry returns the original match': (r) => r.status === 200 && r.json('id') === last.id },
      { route: 'match_retry' });
    replays.add(1);
    return;
  }
  const server = zipf(matchServers);
  const [body, key] = matchBody(server);
  const user = body.teams[0][0];
  const res = http_post(`${base}/matches`, body, user, 'match', { 'Idempotency-Key': key });
  if (ok(res, 'match', [201])) {
    last = { body, key, user, id: res.json('id') };
  }
}
