// Mixed Traffic preset (spec "Load targets"): the gate preset.
// Modes 2 and 3 must hold 1,000 RPS for 5 minutes with server-side p95 < 200 ms, p99 < 400 ms
// and errors < 1% (ADR-0030).
//
//   loadtest/run-step.sh mode2 --preset mixed-traffic --ladder 1000 --duration 5m
//
// Shares: page 55%, history 15%, send 15%, leaderboard 8%, search 4%, match 3%.
import {
  base, data, offsetPaging, scenarios, thresholds, SLO, summaryTrendStats, zipf, pick, ok,
  http_get, http_post, matchBody,
} from './lib/common.js';

export const options = {
  scenarios: scenarios(),
  summaryTrendStats,
  thresholds: thresholds(SLO.p95, 0.01, SLO.p99),
};

// Per-VU keyset cursor per channel, taken from the last page this VU loaded.
const cursors = {};

export default function () {
  const server = zipf(data.servers);
  const channel = zipf(server.channels);
  const user = pick(server.users);
  const r = Math.random();

  if (r < 0.55) {
    const res = http_get(`${base}/channels/${channel}/messages?limit=50`, user, 'channel_page');
    if (ok(res, 'channel_page') && !offsetPaging) {
      const next = res.json('next_before');
      if (next) cursors[channel] = next;
    }
  } else if (r < 0.70) {
    const url = offsetPaging
      ? `${base}/channels/${channel}/messages?limit=50&page=${2 + Math.floor(Math.random() * 5)}`
      : `${base}/channels/${channel}/messages?limit=50${cursors[channel] ? `&before=${cursors[channel]}` : ''}`;
    ok(http_get(url, user, 'history'), 'history');
  } else if (r < 0.85) {
    const res = http_post(`${base}/channels/${channel}/messages`, { content: `k6 says gg ${Date.now()}` }, user, 'send_message');
    ok(res, 'send_message', [201]);
  } else if (r < 0.93) {
    ok(http_get(`${base}/servers/${server.id}/leaderboard?limit=100`, user, 'leaderboard'), 'leaderboard');
  } else if (r < 0.97) {
    ok(http_get(`${base}/servers/${server.id}/search?q=${pick(data.search_terms)}&limit=20`, user, 'search'), 'search');
  } else {
    const ms = server.match_results_channel ? server : zipf(matchServers);
    const [body, key] = matchBody(ms);
    ok(http_post(`${base}/matches`, body, ms.users[0], 'match', { 'Idempotency-Key': key }), 'match', [201]);
  }
}
