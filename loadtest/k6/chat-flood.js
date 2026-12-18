// Chat Flood preset: 1,000 RPS of send message. Target p95 < 200 ms, p99 < 400 ms (server side, ADR-0030),
// errors < 1%. "Every acknowledged write committed" is checked after the run by
// comparing the send_message 201 count in the summary with new rows in messages.
//
//   loadtest/run-step.sh mode2 --preset chat-flood --ladder 1000 --duration 5m
import { base, data, scenarios, thresholds, SLO, summaryTrendStats, zipf, pick, ok, http_post } from './lib/common.js';

export const options = {
  scenarios: scenarios(),
  summaryTrendStats,
  thresholds: thresholds(SLO.p95, 0.01, SLO.p99),
};

export default function () {
  const server = zipf(data.servers);
  const channel = zipf(server.channels);
  const res = http_post(`${base}/channels/${channel}/messages`,
    { content: `flood ${__VU}-${__ITER}` }, pick(server.users), 'send_message');
  ok(res, 'send_message', [201]);
}
