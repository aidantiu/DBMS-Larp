# Final benchmark results (full synthetic seed, 2026-12-18/19)

Data only; the report text is written separately. Raw run records, EXPLAIN plans and Prometheus snapshots are in the folders next to this file.

## Setup

| Item | Value |
|---|---|
| Seed | Synthetic, seed 42 (PR #61): 100k users, 1,000 servers, 816k memberships, 9.7k channels, 500k matches, 4M messages |
| Host A | Azure VM; PostgreSQL limited to 2.5 CPU / 512 MiB |
| Load generator | k6 on the laptop over Tailscale (direct path, about 25 ms) |
| Ablation build | `main` as of 2026-12-18 (pool 12, no gzip) |
| Mode 2 / gate build | `9e9829b` = `main` `c6cdd43` (#75 pool 16) + PR #74 gzip (not merged) |
| Targets (ADR-0030) | server p95 < 200 ms, p99 < 400 ms, errors < 1% |

## Ablation (preset mixed-traffic, ladder 100/200/400/600/800/1000 RPS, 2 min per rung)

Averaged over the whole ladder. Per-rung numbers: `ablation-report.md`.

| Step | Change | Requests | Avg RPS served | Client p95 (ms) | Errors |
|---|---|---|---|---|---|
| A0 | Baseline (Mode 1); aborted early, p95 > 10 s | 23 | 0.7 | 22,933 | 0% |
| A1 | Connection pool | 13,637 | 18.2 | 60,001 | 97.7% |
| A1b | Vacuum | 12,521 | 16.7 | 60,062 | 96.3% |
| A2 | Indexes | 17,361 | 23.1 | 60,009 | 31.4% |
| A3 | Keyset paging | 16,235 | 21.6 | 60,005 | 49.6% |
| A4 | Single rank query (rerun 23:20) | 19,650 | 27.3 | 60,001 | 16.3% |
| A5 | Trigram search index | 26,272 | 34.9 | 59,963 | 4.9% |
| A6 | 3NF tables | 30,653 | 40.8 | 60,000 | 10.4% |
| A7 | Full-text search | 50,979 | 67.9 | 36,805 | 2.4% |
| A8 | 16 partitions | 111,776 | 150.8 | 15,291 | 0.32% |
| A8b | `server_id` denormalized into `messages` | 147,017 | 201.7 | 6,367 | 0.02% |
| A10 | Batched writes | 163,176 | 226.0 | 4,042 | 0.003% |
| A11 | Rank buckets (Mode 2 design) | 193,702 | 263.9 | 8,519 | 0.005% |

Knee per step (highest rung passing p95 < 200 ms): A0–A7 below 100 RPS; A8, A8b, A10, A11 = 200 RPS.

## Mode 2 knee ladder (A11 + pool 16 + gzip, 2 min per rung)

| Offered RPS | Served | Server p95 (ms) | Server p99 (ms) | Errors | Verdict |
|---|---|---|---|---|---|
| 100 | 100 | 35.2 | 65.1 | 0% | PASS |
| 200 | 200 | 39.5 | 80.8 | 0% | PASS |
| 300 | 300 | 71.9 | 211.2 | 0% | PASS |
| 400 | 380 | 4,920 | 6,306 | 0% | FAIL |
| 600 | 383 | 8,496 | 10,336 | 0% | FAIL |
| 800 | 357 | 9,337 | 12,677 | 0% | FAIL |
| 1000 | 212 | 5,977 | 11,957 | 0% | FAIL |

Knee = 300 RPS. A11 without pool 16 and gzip reached 200; both changed together, so neither is credited alone. 1,000 RPS not reached, so the ADR-0030 fallback applies: gate = 70% × 300 = **210 RPS**.

## Gate (A11 + pool 16 + gzip, 210 RPS, 5 min, fresh snapshot each run)

| Run | Served | Server p95 (ms) | Client p95 (ms) | Errors | Valid | Result |
|---|---|---|---|---|---|---|
| 96330b | 210 | 43.6 | 122.0 | 0% | yes | PASS |
| 5832c8 | 210 | 40.8 | 116.8 | 0% | yes | PASS |
| 199008 | 210 | 40.3 | 116.9 | 0% | **no**: k6 dropped 47 iterations | excluded |
| e29bc1 | 198 | 361.1 | 2,798.8 | 0% | yes | FAIL |
| 3a99db | 190 | 355.3 | 2,481.0 | 0.02% | yes | FAIL |
| d15b84 | 210 | 39.4 | 116.5 | 0% | yes | PASS |

- **Valid runs: 5. Passed 3, failed 2.** Median server p95 43.6 ms, median p99 85.7 ms, median errors 0% → `gate-report.md` verdict **PASS** on the median.
- Spread 39.4–361.1 ms: 210 RPS is close to the limit; the 2 failing runs could not sustain 210 RPS and queued.
- The first set of 3 had one invalid run, so the harness reran the set (runs e29bc1, 3a99db, d15b84); all 6 are reported.
- No tuning after the gate (spec: stop tuning after a failed gate).

## Files

- `ablation/`: per-step run records, EXPLAIN plans, Prometheus snapshots, `ablation-*.csv` (A4 rerun is in `ablation/A4/`, not in the CSV)
- `ablation-report.md`: per-rung table for every step
- `mode2/`: knee ladder and gate runs
- `gate-report.md`: verdicts and knee table
- `gate-params.txt`: knee, gate RPS, measured commit
