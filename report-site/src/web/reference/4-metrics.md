---
id: metrics
title: Metrics and workload
lede: "We judged every run on throughput, p95 and p99 latency and error rate, measured at the server under the same mix of traffic."
---

| KPI | Definition | Target |
| --- | --- | --- |
| Throughput | Requests per second the system completed | 1,000 for 5 minutes; if not met, 70% of the highest passing load |
| p95 latency | Time within which 95 of every 100 requests finish, measured inside the API | Under 200 ms |
| p99 latency | Time within which 99 of every 100 requests finish, measured inside the API | Under 400 ms |
| Error rate | Share of requests that failed | Under 1% |
| Highest passing load | The highest rate on the load ladder that meets the latency and error-rate targets | Reported for each step |
| Correctness | Messages in order, exact ranks, every confirmed message stored once | Enforced by design; not checked in the load tests |

<p class="caption">Table 6. Key performance indicators [<a href="#ref-1">1</a>], [<a href="#ref-2">2</a>].</p>

| Operation | Share | Requests per second at 1,000 |
| --- | ---: | ---: |
| Open a channel page | 55% | 550 |
| Load older messages | 15% | 150 |
| Send a message | 15% | 150 |
| Open a server leaderboard | 8% | 80 |
| Search messages in a server | 4% | 40 |
| Record a match result | 3% | 30 |

<p class="caption">Table 7. Mixed-traffic workload used in every run [<a href="#ref-1">1</a>].</p>

Latency targets use server-side numbers, because client-side latency adds the network trip from Manila to Hong Kong. The API reports its own time for each request in a `Server-Timing` header, and k6 records it [[5]](#ref-5). A run counted only if the load generator was not the limit: k6 dropped no requests, sent at least 95% of the planned load, and the laptop stayed under 80% CPU. A gate repeats one rate in several 5-minute runs and is judged on the median run [[1]](#ref-1). Each run also saved query plans, buffer hits and CPU throttling, the time the container was paused for exceeding its CPU quota. These explain a result but do not decide it [[1]](#ref-1).
