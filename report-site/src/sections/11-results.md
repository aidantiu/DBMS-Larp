---
id: results
title: Results
lede: The tuned design held the latency target up to 300 requests per second, below the 1,000 we planned.
---

<table>
  <thead><tr><th>Step</th><th>Change</th><th>Average served (requests per second)</th><th class="num">Highest passing load</th></tr></thead>
  <tbody>
    <tr><td>A0</td><td>Baseline</td><td><span class="bar" style="--v:0.7;--max:263.9"><b>0.7</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A1</td><td>Connection pool</td><td><span class="bar" style="--v:18.2;--max:263.9"><b>18.2</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A1b</td><td>Dead rows removed</td><td><span class="bar" style="--v:16.7;--max:263.9"><b>16.7</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A2</td><td>B-tree indexes</td><td><span class="bar" style="--v:23.1;--max:263.9"><b>23.1</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A3</td><td>Keyset paging</td><td><span class="bar" style="--v:21.6;--max:263.9"><b>21.6</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A4</td><td>One rank query per page</td><td><span class="bar" style="--v:27.3;--max:263.9"><b>27.3</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A5</td><td>Trigram search index</td><td><span class="bar" style="--v:34.9;--max:263.9"><b>34.9</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A6</td><td>Normalized tables</td><td><span class="bar" style="--v:40.8;--max:263.9"><b>40.8</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A7</td><td>Full-text search</td><td><span class="bar" style="--v:67.9;--max:263.9"><b>67.9</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A8</td><td>16 partitions</td><td><span class="bar" style="--v:150.8;--max:263.9"><b>150.8</b><i></i></span></td><td class="num">200</td></tr>
    <tr><td>A8b</td><td>Server ID in messages</td><td><span class="bar" style="--v:201.7;--max:263.9"><b>201.7</b><i></i></span></td><td class="num">200</td></tr>
    <tr><td>A10</td><td>Batched writes</td><td><span class="bar" style="--v:226.0;--max:263.9"><b>226.0</b><i></i></span></td><td class="num">200</td></tr>
    <tr><td>A11</td><td>Rank buckets</td><td><span class="bar" style="--v:263.9;--max:263.9"><b>263.9</b><i></i></span></td><td class="num">200</td></tr>
  </tbody>
</table>
<p class="caption">Table 8. Throughput per ablation step, averaged over the whole load ladder, including the loads that failed. A0's test was stopped early. Highest passing load is in requests per second [<a href="#ref-3">3</a>].</p>

Every step before A8 failed even the lowest load of 100 requests per second. The largest single rise came from partitioning (A8), a step the plan expected to be near neutral at this data size [[1]](#ref-1). A8 was also the first step to pass at 200 requests per second.

<figure>
  <img src="/figures/channel-page-plan-time.svg" alt="Channel-page query time per step on a log scale: about 300 ms through A1b, under 0.25 ms from A2 to A5, about 1 ms from A6 on." />
  <figcaption>Figure 5. Channel-page query time per step, one saved plan each, captured on Host A. These are single plans, not API latency [<a href="#ref-6">6</a>].</figcaption>
</figure>

The saved plans show why. At A0, PostgreSQL scanned the whole message table to find one channel's newest 50 messages. At A2, it walked the new index and stopped after 51 rows, the 50 shown plus one that tells the app an older page exists:

```text
A0  Limit → Gather Merge → Sort
      Seq Scan on messages_raw   3 processes, 3,054,168 rows removed by filter
      buffers: 16,085 hit, 124,000 read          execution 295.6 ms

A2  Limit
      Index Scan using messages_raw_page_idx on messages_raw   51 rows
      buffers: 29 hit, 3 read                    execution 0.163 ms
```

<p class="caption">Listing 2. Channel-page query plans at A0 and A2, from <code>EXPLAIN (ANALYZE, BUFFERS)</code>, trimmed [<a href="#ref-10">10</a>].</p>

At 8 KB per buffer, A0 touched about 1.1 GB of pages to return 51 rows, and A2 touched 256 KB. Indexes (A2) cut the channel-page query from 295.6 ms to 0.16 ms. Keyset paging (A3) cut older history from 23.4 ms at A2 to 0.15 ms. Search within a server fell from 544.1 ms at A0 to 14.7 ms at A10, its lowest, and took 57.0 ms at A11.

Not every step helped every query. Normalized tables (A6) made the channel-page query slower, and rank buckets (A11) did not speed up a single rank query in these samples. Rank buckets also made one rating update slower, 4.76 ms against 0.28 ms at A10, because a trigger now updates the band counts [[6]](#ref-6).

<figure>
  <img src="/figures/mode2-latency.svg" alt="Mode 2 p95 and p99 latency stay under target up to 300 requests per second, then jump to several seconds from 400." />
  <figcaption>Figure 6. Mode 2 server-side latency against offered load: A11 with a pool of 16 connections and gzip responses, 2 minutes per load [<a href="#ref-5">5</a>].</figcaption>
</figure>

At 300 requests per second, Mode 2 held a p95 of 71.9 ms and a p99 of 211.2 ms. At 400 requests per second offered, it served about 380, and p95 rose to 4.9 seconds [[5]](#ref-5).

<figure>
  <img src="/figures/mode2-cpu.svg" alt="PostgreSQL CPU use rises from 0.59 vCPU at 100 requests per second to 2.48 at 400, its limit, where it is throttled 100% of the time." />
  <figcaption>Figure 7. PostgreSQL CPU use and the share of CPU periods in which its quota throttled it, per load step of the Figure 6 run [<a href="#ref-4">4</a>].</figcaption>
</figure>

PostgreSQL ran out of CPU. At 400 requests per second, it used 2.48 of its 2.5 vCPU, and its quota throttled it in every 100 ms scheduling period. Memory was not the limit. PostgreSQL used about 290 MB of its 512 MB, 95% to 96% of page reads came from its buffer cache (the buffer hit ratio), and no query spilled to disk at any load. Above 600 requests per second, served load and CPU use both fell, and this data does not show why [[4]](#ref-4).

Mode 2 added a pool of 16 connections, up from 12, and gzip responses to A11, and raised the highest passing load from 200 to 300 requests per second. Both changed together, so neither is credited alone [[3]](#ref-3).

Because Mode 2 did not reach 1,000, our rules set the gate at 70% of the highest passing load: 210 requests per second [[1]](#ref-1). Of five valid 5-minute runs at 210, three passed and two failed. The median p95 was 43.6 ms, the median p99 85.7 ms and the median error rate 0%, so the gate passed on the median. The two failed runs, at p95 of 361.1 ms and 355.3 ms, show that 210 is close to the limit [[5]](#ref-5). This verdict uses the server-side times the API reported in each response, as recorded by k6. The API's own latency histogram was not reconciled for every run, and two monitoring files of one failed run are empty [[6]](#ref-6).

We then repeated the Mode 2 measurements on real data: 21,884 professional League of Legends games from 2024 to February 2026, imported from Oracle's Elixir [[11]](#ref-11). Users, community servers, matches and messages were still generated to reach the planned sizes. The highest passing load was again 300 requests per second, at a p95 of 44.3 ms and a p99 of 93.8 ms. The 210 requests-per-second gate passed on the median of four valid runs: three passed and one failed, with a median p95 of 37.3 ms and a median p99 of 104.8 ms. In the failed run, PostgreSQL used about 0.7 of its 2.5 vCPU while every pool connection stayed busy, so CPU was not the limit in that run [[13]](#ref-13).
