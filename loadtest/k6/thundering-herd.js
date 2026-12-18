// Hot Channel Thundering Herd preset: 1,500 RPS of one channel's latest page.
// Mode 3 target p95 < 200 ms, p99 < 400 ms (server side, ADR-0030); Modes 1 and 2 are reported, not gated.
//
//   loadtest/run-step.sh mode3 --preset thundering-herd --ladder 1500 --duration 5m
import { base, data, step, scenarios, thresholds, SLO, summaryTrendStats, pick, ok, http_get } from './lib/common.js';

const server = data.servers[0];
const channel = server.hot_channel || server.channels[0];

export const options = {
  scenarios: scenarios(),
  summaryTrendStats,
  thresholds: step === 'A13' ? thresholds(SLO.p95, 0.01, SLO.p99) : thresholds(null),
};

export default function () {
  const res = http_get(`${base}/channels/${channel}/messages?limit=50`, pick(server.users), 'hot_page');
  ok(res, 'hot_page');
}
