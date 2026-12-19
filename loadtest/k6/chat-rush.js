// Chat Rush: a show run for the /demo page, not benchmark evidence. Every iteration posts one chat line
// to the first server's hot channel (where "Watch load test" opens), so the rate ladder is messages per
// second in that one channel. Report only: no latency gate.
//
//   POST /demo-runner/runs {"mode":"rush"}  (web/src/features/demo/presets.ts)
import { base, data, scenarios, thresholds, summaryTrendStats, pick, ok, http_post, chatLine } from './lib/common.js';

const server = data.servers[0];
const channel = server.hot_channel || server.channels[0];

export const options = {
  scenarios: scenarios(),
  summaryTrendStats,
  thresholds: thresholds(null),
};

export default function () {
  const res = http_post(`${base}/channels/${channel}/messages`, { content: chatLine() }, pick(server.users), 'send_message');
  ok(res, 'send_message', [201]);
}
