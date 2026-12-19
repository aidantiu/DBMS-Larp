---
id: limitations
title: Limitations and future work
lede: ""
---

These limits apply to every result above.

- **Mostly generated data.** The ablation steps ran only on a synthetic database generated from a fixed seed [[3]](#ref-3). Mode 2 was also rerun on a seed with 21,884 real professional games and 4,578 real players, about 4% of matches and users; the remaining users, community servers, matches and all messages are still generated [[13]](#ref-13).
- **One run per step.** Each ablation step ran once, so a step's direction is measured but its spread is not [[6]](#ref-6).
- **Two changes measured together.** Mode 2 added the 16-connection pool and gzip responses at the same time, so neither is credited alone [[3]](#ref-3).
- **Correctness enforced, not tested under load.** The schema and transactions enforce message order, exact ranks and stored-once messages; the load tests did not check them separately [[1]](#ref-1).
- **A changed target.** The p95 target moved from 100 ms to 200 ms between the ablation runs and the Mode 2 runs, as noted in the [Overview](#overview) [[2]](#ref-2).
- **A gate close to its limit.** The 210 requests-per-second gate passed on the median of five runs; two of the five failed, and two monitoring files of one failed run are empty [[5]](#ref-5), [[6]](#ref-6).
- **Unexplained overload behaviour.** Above 600 requests per second, served load and CPU use both fell, and the data does not show why [[4]](#ref-4).

### Future work

1. **Reduce CPU cost per request.** CPU, not memory, limited the tuned design: at 400 requests per second, PostgreSQL used its full 2.5 vCPU [[4]](#ref-4). Profiling each query's cost with the `pg_stat_statements` extension, which these runs did not enable, would show which queries to tune next.
2. **Test how throughput scales with CPU.** Repeating the load ladder with more vCPU for PostgreSQL would show whether the highest passing load rises with CPU, and where the next limit appears.
3. **Explain the decline under overload.** Above 600 requests per second, served load and CPU use both fell [[4]](#ref-4). Finding the cause would show how the system fails, not only where.
4. **Repeat each ablation step.** Each step ran once [[6]](#ref-6). Three or more runs per step, from one clean build, would turn each step's direction into a measured effect with its spread.
5. **Isolate the last two changes.** The 16-connection pool and gzip responses were added together [[3]](#ref-3). Measuring them separately would show what each contributes.
6. **Test concurrent writes.** Many match results arriving at once for the same players stress the row locks and the rating-band counts [[6]](#ref-6). A dedicated write-heavy test would show whether rank buckets still pay off under contention, and could check that every rank stays exact and every confirmed message is stored once.
7. **Repeat the ablation on real data.** Only Mode 2 was measured on the imported professional League of Legends results [[13]](#ref-13). Running every step on them would show whether each change's effect holds for real distributions of players, ratings and activity.
8. **Measure the cache layer.** A third mode was designed but not measured: ranks kept in Redis sorted sets, and a 250 ms cache of each channel's latest page [[1]](#ref-1), [[8]](#ref-8). Measuring it would show how much load moves off PostgreSQL, and how long ranks lag behind rating changes.
9. **Add authentication.** The test app picks the acting user from a request header [[1]](#ref-1). Any public deployment needs real authentication.
