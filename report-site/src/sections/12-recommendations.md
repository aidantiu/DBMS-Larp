---
id: recommendations
title: Recommendations
lede: Future work should lower the database's CPU cost per request, strengthen the evidence behind each step and test the design under conditions closer to real use.
---

1. **Reduce CPU cost per request.** CPU, not memory, limited the tuned design: at 400 requests per second, PostgreSQL used its full 2.5 vCPU [[4]](#ref-4). Profiling each query's cost with the `pg_stat_statements` extension, which these runs did not enable, would show which queries to tune next.
2. **Test how throughput scales with CPU.** Repeating the load ladder with more vCPU for PostgreSQL would show whether the highest passing load rises with CPU, and where the next limit appears.
3. **Explain the decline under overload.** Above 600 requests per second, served load and CPU use both fell [[4]](#ref-4). Finding the cause would show how the system fails, not only where.
4. **Repeat each ablation step.** Each step ran once [[6]](#ref-6). Three or more runs per step, from one clean build, would turn each step's direction into a measured effect with its spread.
5. **Isolate the last two changes.** The 16-connection pool and gzip responses were added together [[3]](#ref-3). Measuring them separately would show what each contributes.
6. **Test concurrent writes.** Many match results arriving at once for the same players stress the row locks and the rating-band counts [[6]](#ref-6). A dedicated write-heavy test would show whether rank buckets still pay off under contention, and could check that every rank stays exact and every confirmed message is stored once.
7. **Repeat the ablation on real data.** Only Mode 2 was measured on the imported professional League of Legends results [[13]](#ref-13). Running every step on them would show whether each change's effect holds for real distributions of players, ratings and activity.
8. **Measure the cache layer.** A third mode was designed but not measured: ranks kept in Redis sorted sets, and a 250 ms cache of each channel's latest page [[1]](#ref-1), [[8]](#ref-8). Measuring it would show how much load moves off PostgreSQL, and how long ranks lag behind rating changes.
9. **Add authentication.** The test app picks the acting user from a request header [[1]](#ref-1). Any public deployment needs real authentication.
