# Gate report

Generated 2026-12-19T04:18:19.296Z from `results/`. Server-side p95 comes from `Server-Timing` (k6 `server_total_ms`); confirm against the Prometheus snapshot in each run folder before signing off. Invalid runs are excluded from verdicts.

## Verdicts

| Label | Step | Preset | Hold | Rate (RPS) | Valid runs | Median server p95 (ms) | Spread (ms) | Median server p99 (ms) | Median errors | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mode2 | A11 | mixed-traffic | 2m | 100 | 1 | 34.9 |  | 62.3 | 0.00% | PASS (p95 < 200 ms, p99 < 400 ms) |
| mode2 | A11 | mixed-traffic | 2m | 200 | 1 | 36.3 |  | 68.7 | 0.00% | PASS (p95 < 200 ms, p99 < 400 ms) |
| mode2 | A11 | mixed-traffic | 2m | 300 | 1 | 44.3 |  | 93.8 | 0.00% | PASS (p95 < 200 ms, p99 < 400 ms) |
| mode2 | A11 | mixed-traffic | 2m | 400 | 1 | 424.1 |  | 894.8 | 0.25% | FAIL (target p95 < 200 ms, p99 < 400 ms, errors < 1%) |
| mode2 | A11 | mixed-traffic | 2m | 600 | 1 | 328.0 |  | 594.7 | 26.25% | FAIL (target p95 < 200 ms, p99 < 400 ms, errors < 1%) |
| mode2 | A11 | mixed-traffic | 2m | 800 | 1 | 462.7 |  | 682.8 | 42.39% | FAIL (target p95 < 200 ms, p99 < 400 ms, errors < 1%) |
| mode2 | A11 | mixed-traffic | 2m | 1000 | 1 | 805.7 |  | 1406.0 | 0.00% | FAIL (target p95 < 200 ms, p99 < 400 ms, errors < 1%) |
| mode2 | A11 | mixed-traffic | 5m | 210 | 4 | 37.3 | 36.8 to 8374.9 | 104.8 | 0.00% | PASS (p95 < 200 ms, p99 < 400 ms) |

## Knees and the 70% fallback

If Mode 2's knee is below 1,000 RPS, the gate becomes 70% of the measured knee (spec "Load targets").

| Label | Step | Hold | Highest passing rate (RPS) | Gate |
| --- | --- | --- | --- | --- |
| mode2 | A11 | 2m | 300 | fallback 210 RPS (70% of 300) |

## Runs

| Label | Run | Preset | Status | Valid | Rungs: rate → achieved RPS, server p95, client p95, errors |
| --- | --- | --- | --- | --- | --- |
| mode2 | [20261219T024517Z-8ac7ef](mode2/20261219T024517Z-8ac7ef.json) | mixed-traffic | failed | yes | 100 → 100, 34.9 ms, 117.0 ms, 0.00%<br>200 → 200, 36.3 ms, 115.1 ms, 0.00%<br>300 → 299, 44.3 ms, 122.5 ms, 0.00%<br>400 → 194, 424.1 ms, 5325.6 ms, 0.25%<br>600 → 35, 328.0 ms, 60420.0 ms, 26.25%<br>800 → 20, 462.7 ms, 30229.1 ms, 42.39%<br>1000 → 113, 805.7 ms, 1295.5 ms, 0.00% |
| mode2 | [20261219T031733Z-e722ac](mode2/20261219T031733Z-e722ac.json) | mixed-traffic | passed | yes | 210 → 210, 36.8 ms, 113.4 ms, 0.00% |
| mode2 | [20261219T032536Z-e94e00](mode2/20261219T032536Z-e94e00.json) | mixed-traffic | passed | no: k6 dropped 1 iterations: the laptop could not keep up | 210 → 210, 36.7 ms, 114.0 ms, 0.00% |
| mode2 | [20261219T033340Z-3a5de6](mode2/20261219T033340Z-3a5de6.json) | mixed-traffic | failed | yes | 210 → 133, 8374.9 ms, 6996.5 ms, 0.09% |
| mode2 | [20261219T035605Z-832143](mode2/20261219T035605Z-832143.json) | mixed-traffic | passed | no: k6 dropped 76 iterations: the laptop could not keep up | 210 → 210, 38.6 ms, 123.9 ms, 0.00% |
| mode2 | [20261219T040445Z-bfcd33](mode2/20261219T040445Z-bfcd33.json) | mixed-traffic | passed | yes | 210 → 210, 37.9 ms, 117.5 ms, 0.00% |
| mode2 | [20261219T041304Z-81f425](mode2/20261219T041304Z-81f425.json) | mixed-traffic | passed | yes | 210 → 210, 36.8 ms, 115.4 ms, 0.00% |
