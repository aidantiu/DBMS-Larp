---
owner: Jerico
status: Proposed
spec_version: 2
last_updated: 2026-12-19
---

# Presentation outline and demo script

Draft for the team to rehearse and change. It follows the [presentation flow](../roles/08-docs-presentation-jerico.md#presentation-flow) and uses the final report's figures. Nothing here records a rehearsal or recording that has happened.

## Deck

| Slide | Message | Visual | Suggested presenter (Joshua assigns) |
| --- | --- | --- | --- |
| 1 | Tuning alone took a 2.5 vCPU, 512 MB Postgres from under 100 to 300 RPS within target | Title and group | Joshua |
| 2 | Opening a channel ran 51 queries in the baseline | Report Figure 2, queries per page | Jerico |
| 3 | Mode 1 live: a slow channel page and its plan | Live demo, then report Listing 1 (A0 sequential scan) | Aidan |
| 4 | One change per step, A0 to A11 | Report Table 1, ablation steps | JC |
| 5 | Indexes fixed single queries; partitioning moved the system | Report Figure 5 and Table 8 | JC |
| 6 | Mode 2 under load: target held to 300 RPS | Live demo, then report Figure 6 | Aidan |
| 7 | Why it stops: Postgres reaches its CPU quota at 400 RPS | Report Figure 7 | Aidan |
| 8 | What drifted from the plan | ADR-0011, ADR-0019, ADR-0025, ADR-0030 | Jerico |
| 9 | Recommendations and questions | Report Recommendations | Joshua |

## Demo script

The live parts depend on Host A being up and on the demo pages in [#58](https://github.com/aidantiu/DBMS-Larp/issues/58) and [#64](https://github.com/aidantiu/DBMS-Larp/issues/64). Check both before rehearsal.

1. Open the demo site and sign in through Cloudflare Access.
2. Select Mode 1 and open a busy channel. Point out the page time in the header.
3. Run the channel-page plan comparison in the admin console. Show the sequential scan at A0 and the index scan at A2.
4. Switch to Mode 2 and open the same channel. Point out the page time.
5. Start a short ladder on the live load-test page. Show p95 staying under 200 ms at the lower rungs.
6. Stop the run and return to the deck.

## Fallback recording

Record steps 1 to 5 after the first rehearsal, with the screen and narration. Keep it under 5 minutes, and play it if Host A or the network fails during the presentation. Host A is deleted after delivery, so the recording is the only copy of the live demo.

## Questions to prepare for

| Question | Short answer | Source |
| --- | --- | --- |
| Why not 1,000 RPS? | Postgres sits at its 2.5 vCPU quota and is throttled from 400 RPS, while memory and cache hit ratio stay healthy. That fits a CPU-bound database; per-query profiling has not confirmed which queries use the CPU | Report Results, Figure 7 |
| Is the data real? | The benchmark used the synthetic seed. The real-data import was validated separately | [Data pipeline](data-pipeline.md) |
| Can one run per step prove a gain? | No. Single runs show direction, not a measured effect size; reruns are recommended | [ADR-0012](../adr/0012-ablation-run-counts.md) |
| Did the gate really pass? | On the median of five valid runs: three passed and two failed | [Summary](../../results/final/SUMMARY.md#gate-a11--pool-16--gzip-210-rps-5-min-fresh-snapshot-each-run) |
| What did pool 16 and gzip each add? | Unknown; they changed together | [Summary](../../results/final/SUMMARY.md) |
| Why did A6 slow the channel query? | The saved plans show the change (0.2 ms to 1.2 ms) but not its cause; system throughput still rose | [SQL analysis](sql-host-a-analysis.md) |
