# Mode 2 on real data (Oracle's Elixir import, 2026-12-19)

Data only; the report text is written separately. Raw run records, EXPLAIN plans and Prometheus snapshots are in `mode2/`. The synthetic-seed results are in [`../final/`](../final/SUMMARY.md).

## Setup

| Item | Value |
|---|---|
| Seed | Real data (PR #81, #89): Oracle's Elixir 2024–2026 yearly CSVs (2026 ends 2026-02-27), 21,884 games, 4,578 pro players, 66 leagues. Users, community servers, matches and all messages are still generated to reach the planned sizes (95,422 users, 934 servers, 478,116 matches). Sources and checksums: `data/raw/MANIFEST.json` |
| Host A | Azure VM; PostgreSQL limited to 2.5 CPU / 512 MiB; data disk Premium SSD v2, 3,000 IOPS / 125 MB/s |
| Load generator | k6 on the laptop over Tailscale (direct path, 21–92 ms) |
| Build | `main` `69c4f95` (includes #74 gzip and #75 pool 16) |
| k6 data / EXPLAIN args | Regenerated from this seed (PR #90) |
| Targets (ADR-0030) | server p95 < 200 ms, p99 < 400 ms, errors < 1% |

The ablation steps A0–A10 were not rerun on this seed.

## Mode 2 knee ladder (A11, 2 min per rung)

| Offered RPS | Served | Server p95 (ms) | Server p99 (ms) | Errors | Verdict | Synthetic p95 (ms) |
|---|---|---|---|---|---|---|
| 100 | 100 | 34.9 | 62.3 | 0% | PASS | 35.2 |
| 200 | 200 | 36.3 | 68.7 | 0% | PASS | 39.5 |
| 300 | 299 | 44.3 | 93.8 | 0% | PASS | 71.9 |
| 400 | 194 | 424.1 | 894.8 | 0.25% | FAIL | 4,920 |
| 600 | 35 | 328.0 | 594.7 | 26.25% | FAIL | 8,496 |
| 800 | 20 | 462.7 | 682.8 | 42.39% | FAIL | 9,337 |
| 1000 | 113 | 805.7 | 1,406.0 | 0% | FAIL | 5,977 |

Knee = 300 RPS, the same as on the synthetic seed. 1,000 RPS not reached, so the ADR-0030 fallback applies: gate = 70% × 300 = **210 RPS**.

## Gate (A11, 210 RPS, 5 min, fresh snapshot each run)

| Run | Served | Server p95 (ms) | Client p95 (ms) | Errors | Valid | Result |
|---|---|---|---|---|---|---|
| e722ac | 210 | 36.8 | 113.4 | 0% | yes | PASS |
| e94e00 | 210 | 36.7 | 114.0 | 0% | **no**: k6 dropped 1 iteration | excluded |
| 3a5de6 | 133 | 8,374.9 | 6,996.5 | 0.09% | yes | FAIL |
| 832143 | 210 | 38.6 | 123.9 | 0% | **no**: k6 dropped 76 iterations | excluded |
| bfcd33 | 210 | 37.9 | 117.5 | 0% | yes | PASS |
| 81f425 | 210 | 36.8 | 115.4 | 0% | yes | PASS |

- **Valid runs: 4. Passed 3, failed 1.** Median server p95 37.3 ms, median p99 104.8 ms, median errors 0% → `gate-report.md` verdict **PASS** on the median.
- The first set of 3 had one invalid run, so the harness reran the set; all 6 are reported.
- Run 3a5de6: Postgres used about 0.7 of 2.5 cores while all 16 pool connections stayed busy; search p95 rose to 18–25 s first and the other routes queued behind it. Postgres read about 13k blocks/s against about 25k/s in the passing runs. Likely cause: reads limited by the data disk with a 512 MiB cache. Not proven.
- No tuning after the gate.

## Files

- `mode2/`: knee ladder and gate runs (JSON, `.invalid` markers, EXPLAIN plans, Prometheus snapshots)
- `knee-report.md`: knee ladder verdicts
- `gate-report.md`: gate verdicts and knee table
- `gate-params.txt`: knee, gate RPS, measured commit
