// Hot Channel Thundering Herd preset: 1,500 RPS of one channel's latest page.
// Mode 3 target p95 < 100 ms (server side); Modes 1 and 2 are reported, not gated.
//
//   loadtest/run-step.sh mode3 --preset thundering-herd --ladder 1500 --duration 5m
import { base, data, step, scenarios, thresholds, pick, ok, http_get } from './lib/common.js';

const server = data.servers[0];
const channel = server.hot_channel || server.channels[0];

export const options = {
  scenarios: scenarios(),
  thresholds: thresholds(step === 'A13' ? 100 : null),
};

export default function () {
  const res = http_get(`${base}/channels/${channel}/messages?limit=50`, pick(server.users), 'hot_page');
  ok(res, 'hot_page');
}
