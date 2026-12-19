---
id: experiments
title: Experiments
lede: "We fixed the baseline one change at a time and measured after each change. We call this sequence the ablation ladder."
---

Each step adds exactly one change to the step before it. Step A0 is the baseline, called Mode 1. Step A11 is the last tuning step. Mode 2 is A11 with a pool of 16 connections and gzip responses. One API serves every step, and each request names its step in a header, so any step can be shown live.

<table class="steps">
  <thead><tr><th>Step</th><th>Change</th><th>Average served (requests per second)</th><th class="num">Highest passing load</th></tr></thead>
  <tbody>
    <tr><td>A0</td><td>Baseline: names copied into every row, no indexes, page-number paging, one rank query per author</td><td><span class="bar" style="--v:0.7;--max:263.9"><b>0.7</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A1</td><td>Reuse database connections from a pool</td><td><span class="bar" style="--v:18.2;--max:263.9"><b>18.2</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A1b</td><td>Remove dead rows from the baseline tables (<code>VACUUM FULL</code>)</td><td><span class="bar" style="--v:16.7;--max:263.9"><b>16.7</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A2</td><td>Add B-tree indexes (sorted lookup structures) on the columns that queries filter by</td><td><span class="bar" style="--v:23.1;--max:263.9"><b>23.1</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A3</td><td>Page by the last message ID instead of skipping rows (keyset paging)</td><td><span class="bar" style="--v:21.6;--max:263.9"><b>21.6</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A4</td><td>Rank all authors on a page in one query</td><td><span class="bar" style="--v:27.3;--max:263.9"><b>27.3</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A5</td><td>Index substring search with trigrams (three-character sequences)</td><td><span class="bar" style="--v:34.9;--max:263.9"><b>34.9</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A6</td><td>Move to normalized tables that store each fact once (third normal form), with covering indexes, which answer a query from the index alone</td><td><span class="bar" style="--v:40.8;--max:263.9"><b>40.8</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A7</td><td>Replace substring search with full-text search, which matches whole words, so results can differ</td><td><span class="bar" style="--v:67.9;--max:263.9"><b>67.9</b><i></i></span></td><td class="num">Below 100</td></tr>
    <tr><td>A8</td><td>Split the message table into 16 partitions by a hash of the channel ID</td><td><span class="bar" style="--v:150.8;--max:263.9"><b>150.8</b><i></i></span></td><td class="num">200</td></tr>
    <tr><td>A8b</td><td>Store each message's server ID with the message</td><td><span class="bar" style="--v:201.7;--max:263.9"><b>201.7</b><i></i></span></td><td class="num">200</td></tr>
    <tr><td>A10</td><td>Write new messages in batches</td><td><span class="bar" style="--v:226.0;--max:263.9"><b>226.0</b><i></i></span></td><td class="num">200</td></tr>
    <tr><td>A11</td><td>Keep a count of players per rating band (rank buckets)</td><td><span class="bar" style="--v:263.9;--max:263.9"><b>263.9</b><i></i></span></td><td class="num">200</td></tr>
  </tbody>
</table>
<p class="caption">Table 1. Ablation steps, each adding one change to the step before it, and throughput averaged over the whole load ladder, including the loads that failed. A0's test was stopped early. Highest passing load is in requests per second [<a href="#ref-1">1</a>], [<a href="#ref-3">3</a>].</p>

We skipped A9, a second connection pooler, because the test host ran one API instance. A third mode, a Redis cache layer, was cut for the deadline and was not measured [[8]](#ref-8).


Every step before A8 failed even the lowest load of 100 requests per second. The largest single rise came from partitioning (A8), a step the plan expected to be near neutral at this data size [[1]](#ref-1). A8 was also the first step to pass at 200 requests per second.

<figure>
  <img src="/figures/channel-page-plan-time.svg" alt="Channel-page query time per step on a log scale: about 300 ms through A1b, under 0.25 ms from A2 to A5, about 1 ms from A6 on." />
  <figcaption>Figure 3. Channel-page query time per step, one saved plan each, captured on Host A. These are single plans, not API latency [<a href="#ref-6">6</a>].</figcaption>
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

<p class="caption">Listing 1. Channel-page query plans at A0 and A2, from <code>EXPLAIN (ANALYZE, BUFFERS)</code>, trimmed [<a href="#ref-10">10</a>].</p>

At 8 KB per buffer, A0 touched about 1.1 GB of pages to return 51 rows, and A2 touched 256 KB. Indexes (A2) cut the channel-page query from 295.6 ms to 0.16 ms. Keyset paging (A3) cut older history from 23.4 ms at A2 to 0.15 ms. Search within a server fell from 544.1 ms at A0 to 14.7 ms at A10, its lowest, and took 57.0 ms at A11.

Not every step helped every query. Normalized tables (A6) made the channel-page query slower, and rank buckets (A11) did not speed up a single rank query in these samples. Rank buckets also made one rating update slower, 4.76 ms against 0.28 ms at A10, because a trigger now updates the band counts [[6]](#ref-6).
