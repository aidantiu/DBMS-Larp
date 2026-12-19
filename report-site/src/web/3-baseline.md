---
id: baseline
title: Baseline
lede: "Opening a channel, the most common action in the app, was also one of the costliest in the baseline."
---

A channel page shows the latest 50 messages, and each message carries a badge with its author's rank in the server. Channel-page opens are 550 of every 1,000 requests in our test traffic [[1]](#ref-1).

The baseline answered each page with one query for the messages and one rank query per author: 51 queries for one page. At the 1,000-request target, 550 page opens per second would need 27,500 rank queries per second. Every query scanned whole tables, because the baseline had no indexes [[6]](#ref-6). Every request also opened its own database connection. In the message table, 33.1% of rows were dead: deleted or replaced by an update, but not yet removed by `VACUUM`, so scans still read them [[7]](#ref-7).

<figure>
  <img src="/figures/queries-per-page.svg" alt="The baseline runs 51 queries for one channel page; the tuned design runs 2." />
  <figcaption>Figure 2. Database queries for one channel page: the baseline against the tuned design.</figcaption>
</figure>

One channel-page query took 295.6 ms on its own [[6]](#ref-6). Under load, the test was stopped early once p95 passed 10 seconds; the client-side p95 was 22.9 seconds [[3]](#ref-3).
