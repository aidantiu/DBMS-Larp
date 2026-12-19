---
id: overview
title: Overview
lede: "We tuned a PostgreSQL database one change at a time and measured each change. The tuned design met its targets up to 300 of the planned 1,000 requests per second."
---

We built a chat app in which every message shows its author's rank on a server leaderboard. We ran it on a database limited to 2.5 vCPU and 512 MB of memory. Our objectives were to:

1. Build a baseline that is slow for known reasons: no indexes, one rank query per author and a new database connection per request.
2. Add one change per step and run the same load test after each step, so each gain belongs to one change.
3. Serve 1,000 requests per second of mixed traffic for 5 minutes with errors under 1%, a server-side 95th-percentile latency (p95) under 200 ms and a 99th-percentile latency (p99) under 400 ms. The p95 is the time within which 95 of every 100 requests finish [[1]](#ref-1).
4. Design every step to keep results correct: messages in order, exact ranks and every confirmed message stored once. The schema and transactions enforce these rules; the load tests did not check them separately.
5. Back every performance claim with a saved result or query plan.

The p95 target was first 100 ms. We moved it to 200 ms on 18 December 2026, after the ablation runs and before the Mode 2 runs, after comparing published targets for database-backed services [[2]](#ref-2).
