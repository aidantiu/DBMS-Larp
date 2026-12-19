# Gate report

Generated 2026-12-18T20:46:05.605Z from `/tmp/wt-gzip/results/final/ablation/`. Server-side p95 comes from `Server-Timing` (k6 `server_total_ms`); confirm against the Prometheus snapshot in each run folder before signing off. Invalid runs are excluded from verdicts.

## Verdicts

| Label | Step | Preset | Hold | Rate (RPS) | Valid runs | Median server p95 (ms) | Spread (ms) | Median server p99 (ms) | Median errors | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A0 | A0 | smoke | 30s | 10 | 0 | n/a |  | n/a | n/a | no valid runs |
| A0 | A0 | smoke | 30s | 20 | 0 | n/a |  | n/a | n/a | no valid runs |
| A0 | A0 | mixed-traffic | 2m | 100 | 1 | 22898.2 |  | n/a | 0.00% | PASS (Mode 1 broke by 200 RPS) |
| A0 | A0 | mixed-traffic | 2m | 200 | 0 | n/a |  | n/a | n/a | no valid runs |
| A0 | A0 | mixed-traffic | 2m | 400 | 0 | n/a |  | n/a | n/a | no valid runs |
| A0 | A0 | mixed-traffic | 2m | 600 | 0 | n/a |  | n/a | n/a | no valid runs |
| A0 | A0 | mixed-traffic | 2m | 800 | 0 | n/a |  | n/a | n/a | no valid runs |
| A0 | A0 | mixed-traffic | 2m | 1000 | 0 | n/a |  | n/a | n/a | no valid runs |
| A1 | A1 | mixed-traffic | 2m | 100 | 1 | 56811.0 |  | n/a | 95.98% | reported, errors >= 1% |
| A1 | A1 | mixed-traffic | 2m | 200 | 1 | 58862.5 |  | n/a | 93.40% | reported, errors >= 1% |
| A1 | A1 | mixed-traffic | 2m | 400 | 1 | 58365.5 |  | n/a | 96.83% | reported, errors >= 1% |
| A1 | A1 | mixed-traffic | 2m | 600 | 1 | 58728.4 |  | n/a | 97.76% | reported, errors >= 1% |
| A1 | A1 | mixed-traffic | 2m | 800 | 1 | 55181.3 |  | n/a | 98.69% | reported, errors >= 1% |
| A1 | A1 | mixed-traffic | 2m | 1000 | 1 | 59530.8 |  | n/a | 98.85% | reported, errors >= 1% |
| A10 | A10 | mixed-traffic | 2m | 100 | 1 | 37.4 |  | n/a | 0.00% | reported (no target) |
| A10 | A10 | mixed-traffic | 2m | 200 | 1 | 51.6 |  | n/a | 0.00% | reported (no target) |
| A10 | A10 | mixed-traffic | 2m | 400 | 1 | 3060.0 |  | n/a | 0.00% | reported (no target) |
| A10 | A10 | mixed-traffic | 2m | 600 | 1 | 2395.8 |  | n/a | 0.01% | reported (no target) |
| A10 | A10 | mixed-traffic | 2m | 800 | 1 | 415.4 |  | n/a | 0.00% | reported (no target) |
| A10 | A10 | mixed-traffic | 2m | 1000 | 1 | 1349.7 |  | n/a | 0.00% | reported (no target) |
| A11 | A11 | mixed-traffic | 2m | 100 | 1 | 35.8 |  | n/a | 0.00% | PASS (p95 < 200 ms, p99 < 400 ms) (no p99 recorded) |
| A11 | A11 | mixed-traffic | 2m | 200 | 1 | 42.2 |  | n/a | 0.00% | PASS (p95 < 200 ms, p99 < 400 ms) (no p99 recorded) |
| A11 | A11 | mixed-traffic | 2m | 400 | 1 | 627.0 |  | n/a | 0.02% | FAIL (target p95 < 200 ms, p99 < 400 ms, errors < 1%) |
| A11 | A11 | mixed-traffic | 2m | 600 | 1 | 4761.2 |  | n/a | 0.01% | FAIL (target p95 < 200 ms, p99 < 400 ms, errors < 1%) |
| A11 | A11 | mixed-traffic | 2m | 800 | 1 | 8697.4 |  | n/a | 0.00% | FAIL (target p95 < 200 ms, p99 < 400 ms, errors < 1%) |
| A11 | A11 | mixed-traffic | 2m | 1000 | 1 | 8283.6 |  | n/a | 0.00% | FAIL (target p95 < 200 ms, p99 < 400 ms, errors < 1%) |
| A1b | A1b | mixed-traffic | 2m | 100 | 1 | 59033.9 |  | n/a | 81.19% | reported, errors >= 1% |
| A1b | A1b | mixed-traffic | 2m | 200 | 1 | 58778.5 |  | n/a | 90.00% | reported, errors >= 1% |
| A1b | A1b | mixed-traffic | 2m | 400 | 1 | 59336.5 |  | n/a | 94.77% | reported, errors >= 1% |
| A1b | A1b | mixed-traffic | 2m | 600 | 1 | 58777.6 |  | n/a | 96.86% | reported, errors >= 1% |
| A1b | A1b | mixed-traffic | 2m | 800 | 1 | 59513.9 |  | n/a | 97.79% | reported, errors >= 1% |
| A1b | A1b | mixed-traffic | 2m | 1000 | 1 | 58951.1 |  | n/a | 98.28% | reported, errors >= 1% |
| A2 | A2 | mixed-traffic | 2m | 100 | 1 | 14839.6 |  | n/a | 0.00% | reported (no target) |
| A2 | A2 | mixed-traffic | 2m | 200 | 1 | 30891.0 |  | n/a | 0.00% | reported (no target) |
| A2 | A2 | mixed-traffic | 2m | 400 | 1 | 56131.3 |  | n/a | 8.74% | reported, errors >= 1% |
| A2 | A2 | mixed-traffic | 2m | 600 | 1 | 59444.2 |  | n/a | 32.08% | reported, errors >= 1% |
| A2 | A2 | mixed-traffic | 2m | 800 | 1 | 58599.3 |  | n/a | 50.60% | reported, errors >= 1% |
| A2 | A2 | mixed-traffic | 2m | 1000 | 1 | 58255.6 |  | n/a | 58.46% | reported, errors >= 1% |
| A3 | A3 | mixed-traffic | 2m | 100 | 1 | 18305.6 |  | n/a | 0.00% | reported (no target) |
| A3 | A3 | mixed-traffic | 2m | 200 | 1 | 29858.4 |  | n/a | 7.77% | reported, errors >= 1% |
| A3 | A3 | mixed-traffic | 2m | 400 | 1 | 35008.6 |  | n/a | 46.45% | reported, errors >= 1% |
| A3 | A3 | mixed-traffic | 2m | 600 | 1 | 57682.2 |  | n/a | 67.50% | reported, errors >= 1% |
| A3 | A3 | mixed-traffic | 2m | 800 | 1 | 55145.2 |  | n/a | 65.12% | reported, errors >= 1% |
| A3 | A3 | mixed-traffic | 2m | 1000 | 1 | 59370.2 |  | n/a | 63.20% | reported, errors >= 1% |
| A4 | A4 | mixed-traffic | 2m | 100 | 1 | 12033.6 |  | n/a | 0.00% | reported (no target) |
| A4 | A4 | mixed-traffic | 2m | 200 | 1 | 23272.5 |  | n/a | 0.00% | reported (no target) |
| A4 | A4 | mixed-traffic | 2m | 400 | 1 | 45725.5 |  | n/a | 0.00% | reported (no target) |
| A4 | A4 | mixed-traffic | 2m | 600 | 1 | 58865.2 |  | n/a | 12.68% | reported, errors >= 1% |
| A4 | A4 | mixed-traffic | 2m | 800 | 1 | 59786.3 |  | n/a | 31.61% | reported, errors >= 1% |
| A4 | A4 | mixed-traffic | 2m | 1000 | 1 | 59380.1 |  | n/a | 36.10% | reported, errors >= 1% |
| A5 | A5 | mixed-traffic | 2m | 100 | 1 | 7689.7 |  | n/a | 0.00% | reported (no target) |
| A5 | A5 | mixed-traffic | 2m | 200 | 1 | 13560.2 |  | n/a | 0.00% | reported (no target) |
| A5 | A5 | mixed-traffic | 2m | 400 | 1 | 29557.2 |  | n/a | 0.00% | reported (no target) |
| A5 | A5 | mixed-traffic | 2m | 600 | 1 | 48663.1 |  | n/a | 0.00% | reported (no target) |
| A5 | A5 | mixed-traffic | 2m | 800 | 1 | 59569.8 |  | n/a | 6.54% | reported, errors >= 1% |
| A5 | A5 | mixed-traffic | 2m | 1000 | 1 | 59503.4 |  | n/a | 20.97% | reported, errors >= 1% |
| A6 | A6 | mixed-traffic | 2m | 100 | 1 | 8270.2 |  | n/a | 0.00% | reported (no target) |
| A6 | A6 | mixed-traffic | 2m | 200 | 1 | 12881.4 |  | n/a | 0.00% | reported (no target) |
| A6 | A6 | mixed-traffic | 2m | 400 | 1 | 22584.8 |  | n/a | 2.50% | reported, errors >= 1% |
| A6 | A6 | mixed-traffic | 2m | 600 | 1 | 22080.6 |  | n/a | 29.96% | reported, errors >= 1% |
| A6 | A6 | mixed-traffic | 2m | 800 | 1 | 35492.3 |  | n/a | 17.24% | reported, errors >= 1% |
| A6 | A6 | mixed-traffic | 2m | 1000 | 1 | 56020.4 |  | n/a | 13.82% | reported, errors >= 1% |
| A7 | A7 | mixed-traffic | 2m | 100 | 1 | 2622.6 |  | n/a | 0.00% | reported (no target) |
| A7 | A7 | mixed-traffic | 2m | 200 | 1 | 8728.0 |  | n/a | 0.00% | reported (no target) |
| A7 | A7 | mixed-traffic | 2m | 400 | 1 | 11312.1 |  | n/a | 6.76% | reported, errors >= 1% |
| A7 | A7 | mixed-traffic | 2m | 600 | 1 | 7355.3 |  | n/a | 6.45% | reported, errors >= 1% |
| A7 | A7 | mixed-traffic | 2m | 800 | 1 | 23098.0 |  | n/a | 2.93% | reported, errors >= 1% |
| A7 | A7 | mixed-traffic | 2m | 1000 | 1 | 33460.9 |  | n/a | 0.00% | reported (no target) |
| A8 | A8 | mixed-traffic | 2m | 100 | 1 | 18.3 |  | n/a | 0.00% | reported (no target) |
| A8 | A8 | mixed-traffic | 2m | 200 | 1 | 39.2 |  | n/a | 0.00% | reported (no target) |
| A8 | A8 | mixed-traffic | 2m | 400 | 1 | 231.1 |  | n/a | 1.05% | reported, errors >= 1% |
| A8 | A8 | mixed-traffic | 2m | 600 | 1 | 977.9 |  | n/a | 0.78% | reported (no target) |
| A8 | A8 | mixed-traffic | 2m | 800 | 1 | 3321.2 |  | n/a | 0.00% | reported (no target) |
| A8 | A8 | mixed-traffic | 2m | 1000 | 1 | 2625.2 |  | n/a | 0.27% | reported (no target) |
| A8b | A8b | mixed-traffic | 2m | 100 | 1 | 18.0 |  | n/a | 0.00% | reported (no target) |
| A8b | A8b | mixed-traffic | 2m | 200 | 1 | 34.2 |  | n/a | 0.00% | reported (no target) |
| A8b | A8b | mixed-traffic | 2m | 400 | 1 | 200.7 |  | n/a | 0.11% | reported (no target) |
| A8b | A8b | mixed-traffic | 2m | 600 | 1 | 3498.3 |  | n/a | 0.00% | reported (no target) |
| A8b | A8b | mixed-traffic | 2m | 800 | 1 | 1290.0 |  | n/a | 0.00% | reported (no target) |
| A8b | A8b | mixed-traffic | 2m | 1000 | 1 | 2373.7 |  | n/a | 0.00% | reported (no target) |

## Knees and the 70% fallback

If Mode 2's knee is below 1,000 RPS, the gate becomes 70% of the measured knee (spec "Load targets").

| Label | Step | Hold | Highest passing rate (RPS) | Gate |
| --- | --- | --- | --- | --- |
| A11 | A11 | 2m | 200 | fallback 140 RPS (70% of 200) |

## Runs

| Label | Run | Preset | Status | Valid | Rungs: rate → achieved RPS, server p95, client p95, errors |
| --- | --- | --- | --- | --- | --- |
| A0 | [20261218T105954Z-b96574](ablation/A0/20261218T105954Z-b96574.json) | smoke | failed | yes | 10 → 0, n/a ms, n/a ms, n/a · 20 → 0, n/a ms, n/a ms, n/a |
| A0 | [20261218T110508Z-e52d78](ablation/A0/20261218T110508Z-e52d78.json) | mixed-traffic | failed | yes | 100 → 0, 22898.2 ms, 22932.6 ms, 0.00% · 200 → 0, 0.0 ms, 0.0 ms, 0.00% · 400 → 0, 0.0 ms, 0.0 ms, 0.00% · 600 → 0, 0.0 ms, 0.0 ms, 0.00% · 800 → 0, 0.0 ms, 0.0 ms, 0.00% · 1000 → 0, 0.0 ms, 0.0 ms, 0.00% |
| A1 | [20261218T110930Z-a2eba6](ablation/A1/20261218T110930Z-a2eba6.json) | mixed-traffic | failed | yes | 100 → 13, 56811.0 ms, 59973.1 ms, 95.98% · 200 → 7, 58862.5 ms, 59977.8 ms, 93.40% · 400 → 13, 58365.5 ms, 59977.1 ms, 96.83% · 600 → 20, 58728.4 ms, 60045.3 ms, 97.76% · 800 → 27, 55181.3 ms, 59994.1 ms, 98.69% · 1000 → 33, 59530.8 ms, 60030.2 ms, 98.85% |
| A10 | [20261218T143304Z-a5f8f3](ablation/A10/20261218T143304Z-a5f8f3.json) | mixed-traffic | failed | yes | 100 → 100, 37.4 ms, 263.9 ms, 0.00% · 200 → 199, 51.6 ms, 230.2 ms, 0.00% · 400 → 365, 3060.0 ms, 3665.3 ms, 0.00% · 600 → 296, 2395.8 ms, 7832.0 ms, 0.01% · 800 → 170, 415.4 ms, 3917.7 ms, 0.00% · 1000 → 230, 1349.7 ms, 4083.4 ms, 0.00% |
| A11 | [20261218T150245Z-8aa1e9](ablation/A11/20261218T150245Z-8aa1e9.json) | mixed-traffic | failed | yes | 100 → 99, 35.8 ms, 777.5 ms, 0.00% · 200 → 199, 42.2 ms, 323.8 ms, 0.00% · 400 → 261, 627.0 ms, 10077.1 ms, 0.02% · 600 → 347, 4761.2 ms, 8769.3 ms, 0.01% · 800 → 374, 8697.4 ms, 7709.5 ms, 0.00% · 1000 → 333, 8283.6 ms, 10431.0 ms, 0.00% |
| A1b | [20261218T112712Z-219368](ablation/A1b/20261218T112712Z-219368.json) | mixed-traffic | failed | yes | 100 → 4, 59033.9 ms, 59976.2 ms, 81.19% · 200 → 7, 58778.5 ms, 59972.8 ms, 90.00% · 400 → 14, 59336.5 ms, 59973.6 ms, 94.77% · 600 → 20, 58777.6 ms, 59982.0 ms, 96.86% · 800 → 27, 59513.9 ms, 60144.5 ms, 97.79% · 1000 → 34, 58951.1 ms, 60165.3 ms, 98.28% |
| A2 | [20261218T114418Z-37f9b1](ablation/A2/20261218T114418Z-37f9b1.json) | mixed-traffic | failed | yes | 100 → 19, 14839.6 ms, 14900.4 ms, 0.00% · 200 → 18, 30891.0 ms, 31084.5 ms, 0.00% · 400 → 18, 56131.3 ms, 59966.7 ms, 8.74% · 600 → 24, 59444.2 ms, 59979.8 ms, 32.08% · 800 → 30, 58599.3 ms, 60035.2 ms, 50.60% · 1000 → 36, 58255.6 ms, 60074.2 ms, 58.46% |
| A3 | [20261218T120133Z-771341](ablation/A3/20261218T120133Z-771341.json) | mixed-traffic | failed | yes | 100 → 15, 18305.6 ms, 19623.2 ms, 0.00% · 200 → 13, 29858.4 ms, 60000.7 ms, 7.77% · 400 → 18, 35008.6 ms, 60001.7 ms, 46.45% · 600 → 23, 57682.2 ms, 60005.5 ms, 67.50% · 800 → 29, 55145.2 ms, 60007.8 ms, 65.12% · 1000 → 37, 59370.2 ms, 60023.0 ms, 63.20% |
| A4 | [20261218T152008Z-7457a7](ablation/A4/20261218T152008Z-7457a7.json) | mixed-traffic | failed | yes | 100 → 25, 12033.6 ms, 12103.0 ms, 0.00% · 200 → 22, 23272.5 ms, 23392.2 ms, 0.00% · 400 → 23, 45725.5 ms, 45864.6 ms, 0.00% · 600 → 26, 58865.2 ms, 59977.4 ms, 12.68% · 800 → 29, 59786.3 ms, 60004.8 ms, 31.61% · 1000 → 39, 59380.1 ms, 60025.2 ms, 36.10% |
| A5 | [20261218T122537Z-aecf0c](ablation/A5/20261218T122537Z-aecf0c.json) | mixed-traffic | failed | yes | 100 → 35, 7689.7 ms, 8903.6 ms, 0.00% · 200 → 37, 13560.2 ms, 15258.7 ms, 0.00% · 400 → 35, 29557.2 ms, 33503.6 ms, 0.00% · 600 → 35, 48663.1 ms, 49512.7 ms, 0.00% · 800 → 37, 59569.8 ms, 60000.4 ms, 6.54% · 1000 → 40, 59503.4 ms, 60030.8 ms, 20.97% |
| A6 | [20261218T124541Z-87905a](ablation/A6/20261218T124541Z-87905a.json) | mixed-traffic | failed | yes | 100 → 47, 8270.2 ms, 8384.2 ms, 0.00% · 200 → 40, 12881.4 ms, 17843.9 ms, 0.00% · 400 → 39, 22584.8 ms, 47809.1 ms, 2.50% · 600 → 40, 22080.6 ms, 60003.3 ms, 29.96% · 800 → 43, 35492.3 ms, 60003.3 ms, 17.24% · 1000 → 46, 56020.4 ms, 60000.8 ms, 13.82% |
| A7 | [20261218T130853Z-a89382](ablation/A7/20261218T130853Z-a89382.json) | mixed-traffic | failed | yes | 100 → 74, 2622.6 ms, 4660.4 ms, 0.00% · 200 → 65, 8728.0 ms, 11557.1 ms, 0.00% · 400 → 56, 11312.1 ms, 60000.7 ms, 6.76% · 600 → 61, 7355.3 ms, 57362.6 ms, 6.45% · 800 → 86, 23098.0 ms, 42077.2 ms, 2.93% · 1000 → 82, 33460.9 ms, 34987.0 ms, 0.00% |
| A8 | [20261218T133339Z-4468d7](ablation/A8/20261218T133339Z-4468d7.json) | mixed-traffic | failed | yes | 100 → 99, 18.3 ms, 990.6 ms, 0.00% · 200 → 171, 39.2 ms, 4765.7 ms, 0.00% · 400 → 125, 231.1 ms, 27526.5 ms, 1.05% · 600 → 157, 977.9 ms, 21501.7 ms, 0.78% · 800 → 222, 3321.2 ms, 4984.9 ms, 0.00% · 1000 → 159, 2625.2 ms, 25894.2 ms, 0.27% |
| A8b | [20261218T140407Z-25d737](ablation/A8b/20261218T140407Z-25d737.json) | mixed-traffic | failed | yes | 100 → 99, 18.0 ms, 622.8 ms, 0.00% · 200 → 166, 34.2 ms, 4188.0 ms, 0.00% · 400 → 214, 200.7 ms, 12329.7 ms, 0.11% · 600 → 343, 3498.3 ms, 5060.3 ms, 0.00% · 800 → 240, 1290.0 ms, 5560.6 ms, 0.00% · 1000 → 163, 2373.7 ms, 2967.0 ms, 0.00% |
