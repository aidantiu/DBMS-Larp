---
id: solution
title: Our solution
lede: We fixed the baseline one change at a time and measured after each change. We call this sequence the ablation ladder.
---

Each step adds exactly one change to the step before it. Step A0 is the baseline, called Mode 1. Step A11 is the last tuning step. Mode 2 is A11 with a pool of 16 connections and gzip responses. One API serves every step, and each request names its step in a header, so any step can be shown live.

| Step | Change |
| --- | --- |
| A0 | Baseline: names copied into every row, no indexes, page-number paging, one rank query per author |
| A1 | Reuse database connections from a pool |
| A1b | Remove dead rows from the baseline tables (`VACUUM FULL`) |
| A2 | Add B-tree indexes (sorted lookup structures) on the columns that queries filter by |
| A3 | Page by the last message ID instead of skipping rows (keyset paging) |
| A4 | Rank all authors on a page in one query |
| A5 | Index substring search with trigrams (three-character sequences) |
| A6 | Move to normalized tables that store each fact once (third normal form), with covering indexes, which answer a query from the index alone |
| A7 | Replace substring search with full-text search, which matches whole words, so results can differ |
| A8 | Split the message table into 16 partitions by a hash of the channel ID |
| A8b | Store each message's server ID with the message |
| A10 | Write new messages in batches |
| A11 | Keep a count of players per rating band (rank buckets) |

<p class="caption">Table 1. Ablation steps, each adding one change to the step before it [<a href="#ref-1">1</a>].</p>

We skipped A9, a second connection pooler, because the test host ran one API instance. A third mode, a Redis cache layer, was cut for the deadline and was not measured [[8]](#ref-8).
