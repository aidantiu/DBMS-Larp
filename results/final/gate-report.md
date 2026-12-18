# Gate report

Generated 2026-12-18T20:46:05.715Z from `/tmp/wt-gzip/results/final/`. Server-side p95 comes from `Server-Timing` (k6 `server_total_ms`); confirm against the Prometheus snapshot in each run folder before signing off. Invalid runs are excluded from verdicts.

## Verdicts

| Label | Step | Preset | Hold | Rate (RPS) | Valid runs | Median server p95 (ms) | Spread (ms) | Median server p99 (ms) | Median errors | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mode2 | A11 | mixed-traffic | 2m | 100 | 1 | 35.2 |  | 65.1 | 0.00% | PASS (p95 < 200 ms, p99 < 400 ms) |
| mode2 | A11 | mixed-traffic | 2m | 200 | 1 | 39.5 |  | 80.8 | 0.00% | PASS (p95 < 200 ms, p99 < 400 ms) |
| mode2 | A11 | mixed-traffic | 2m | 300 | 1 | 71.9 |  | 211.2 | 0.00% | PASS (p95 < 200 ms, p99 < 400 ms) |
| mode2 | A11 | mixed-traffic | 2m | 400 | 1 | 4920.3 |  | 6306.4 | 0.00% | FAIL (target p95 < 200 ms, p99 < 400 ms, errors < 1%) |
| mode2 | A11 | mixed-traffic | 2m | 600 | 1 | 8496.2 |  | 10335.8 | 0.00% | FAIL (target p95 < 200 ms, p99 < 400 ms, errors < 1%) |
| mode2 | A11 | mixed-traffic | 2m | 800 | 1 | 9337.3 |  | 12677.4 | 0.00% | FAIL (target p95 < 200 ms, p99 < 400 ms, errors < 1%) |
| mode2 | A11 | mixed-traffic | 2m | 1000 | 1 | 5977.2 |  | 11957.1 | 0.00% | FAIL (target p95 < 200 ms, p99 < 400 ms, errors < 1%) |
| mode2 | A11 | mixed-traffic | 5m | 210 | 5 | 43.6 | 39.4 to 361.1 | 85.7 | 0.00% | PASS (p95 < 200 ms, p99 < 400 ms) |

## Knees and the 70% fallback

If Mode 2's knee is below 1,000 RPS, the gate becomes 70% of the measured knee (spec "Load targets").

| Label | Step | Hold | Highest passing rate (RPS) | Gate |
| --- | --- | --- | --- | --- |
| mode2 | A11 | 2m | 300 | fallback 210 RPS (70% of 300) |

## Runs

| Label | Run | Preset | Status | Valid | Rungs: rate → achieved RPS, server p95, client p95, errors |
| --- | --- | --- | --- | --- | --- |
| mode2 | [20261218T183134Z-998823](mode2/20261218T183134Z-998823.json) | mixed-traffic | failed | yes | 100 → 100, 35.2 ms, 112.4 ms, 0.00%<br>200 → 200, 39.5 ms, 116.3 ms, 0.00%<br>300 → 300, 71.9 ms, 141.3 ms, 0.00%<br>400 → 380, 4920.3 ms, 4099.6 ms, 0.00%<br>600 → 383, 8496.2 ms, 6871.3 ms, 0.00%<br>800 → 357, 9337.3 ms, 8415.2 ms, 0.00%<br>1000 → 212, 5977.2 ms, 8871.4 ms, 0.00% |
| mode2 | [20261218T190414Z-96330b](mode2/20261218T190414Z-96330b.json) | mixed-traffic | passed | yes | 210 → 210, 43.6 ms, 122.0 ms, 0.00% |
| mode2 | [20261218T191155Z-5832c8](mode2/20261218T191155Z-5832c8.json) | mixed-traffic | passed | yes | 210 → 210, 40.8 ms, 116.8 ms, 0.00% |
| mode2 | [20261218T192016Z-199008](mode2/20261218T192016Z-199008.json) | mixed-traffic | passed | no: k6 dropped 47 iterations: the laptop could not keep up | 210 → 210, 40.3 ms, 116.9 ms, 0.00% |
| mode2 | [20261218T194322Z-e29bc1](mode2/20261218T194322Z-e29bc1.json) | mixed-traffic | failed | yes | 210 → 198, 361.1 ms, 2798.8 ms, 0.00% |
| mode2 | [20261218T195202Z-3a99db](mode2/20261218T195202Z-3a99db.json) | mixed-traffic | failed | yes | 210 → 190, 355.3 ms, 2481.0 ms, 0.02% |
| mode2 | [20261218T204050Z-d15b84](mode2/20261218T204050Z-d15b84.json) | mixed-traffic | passed | yes | 210 → 210, 39.4 ms, 116.5 ms, 0.00% |
