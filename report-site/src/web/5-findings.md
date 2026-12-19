---
id: findings
title: Findings
lede: "The tuned design held the latency target up to 300 requests per second, below the 1,000 we planned."
---

<figure>
  <img src="/figures/mode2-latency.svg" alt="Mode 2 p95 and p99 latency stay under target up to 300 requests per second, then jump to several seconds from 400." />
  <figcaption>Figure 4. Mode 2 server-side latency against offered load: A11 with a pool of 16 connections and gzip responses, 2 minutes per load [<a href="#ref-5">5</a>].</figcaption>
</figure>

At 300 requests per second, Mode 2 held a p95 of 71.9 ms and a p99 of 211.2 ms. At 400 requests per second offered, it served about 380, and p95 rose to 4.9 seconds [[5]](#ref-5).

<figure>
  <img src="/figures/mode2-cpu.svg" alt="PostgreSQL CPU use rises from 0.59 vCPU at 100 requests per second to 2.48 at 400, its limit, where it is throttled 100% of the time." />
  <figcaption>Figure 5. PostgreSQL CPU use and the share of CPU periods in which its quota throttled it, per load step of the Figure 4 run [<a href="#ref-4">4</a>].</figcaption>
</figure>

PostgreSQL ran out of CPU. At 400 requests per second, it used 2.48 of its 2.5 vCPU, and its quota throttled it in every 100 ms scheduling period. Memory was not the limit. PostgreSQL used about 290 MB of its 512 MB, 95% to 96% of page reads came from its buffer cache (the buffer hit ratio), and no query spilled to disk at any load. Above 600 requests per second, served load and CPU use both fell, and this data does not show why [[4]](#ref-4).

Mode 2 added a pool of 16 connections, up from 12, and gzip responses to A11, and raised the highest passing load from 200 to 300 requests per second. Both changed together, so neither is credited alone [[3]](#ref-3).

Because Mode 2 did not reach 1,000, our rules set the gate at 70% of the highest passing load: 210 requests per second [[1]](#ref-1). Of five valid 5-minute runs at 210, three passed and two failed. The median p95 was 43.6 ms, the median p99 85.7 ms and the median error rate 0%, so the gate passed on the median. The two failed runs, at p95 of 361.1 ms and 355.3 ms, show that 210 is close to the limit [[5]](#ref-5). This verdict uses the server-side times the API reported in each response, as recorded by k6. The API's own latency histogram was not reconciled for every run, and two monitoring files of one failed run are empty [[6]](#ref-6).

We then repeated the Mode 2 measurements on real data: 21,884 professional League of Legends games from 2024 to February 2026, imported from Oracle's Elixir [[11]](#ref-11). Users, community servers, matches and messages were still generated to reach the planned sizes. The highest passing load was again 300 requests per second, at a p95 of 44.3 ms and a p99 of 93.8 ms. The 210 requests-per-second gate passed on the median of four valid runs: three passed and one failed, with a median p95 of 37.3 ms and a median p99 of 104.8 ms. In the failed run, PostgreSQL used about 0.7 of its 2.5 vCPU while every pool connection stayed busy, so CPU was not the limit in that run [[13]](#ref-13).


### Summary

We did not reach the 1,000 requests per second we planned. Instead, we can show which changes moved the result, by how much, and where the evidence is.

Four findings carry beyond this project. Indexes and keyset paging fixed single queries, turning tens to hundreds of milliseconds into fractions of one [[6]](#ref-6). Query shape also mattered: one rank query per page replaced 50 [[1]](#ref-1). In single runs per step, the largest system-level gain came from partitioning, a step we expected to change little, which shows why each change must be measured rather than assumed [[3]](#ref-3). Finally, the tuned database ran out of CPU while memory still had room, the opposite of what we expected [[4]](#ref-4).

Every number on this site traces to a file in our repository, so another team can rerun the test and check our claims [[9]](#ref-9).
