---
owner: Jerico
status: Accepted
spec_version: 2
last_updated: 2026-12-19
---

# 08 Documentation and presentation: Jerico

Documentation and presentation lead

## Mission

Keep the written record true to what was built, and turn the results into a report and a demo that an examiner can follow in one sitting.

## Reads first

[Document map](../00-high-level-spec.md#document-map), [ADR process](../00-high-level-spec.md#adr-process), [Ablation ladder](../00-high-level-spec.md#ablation-ladder), [Load targets](../00-high-level-spec.md#load-targets), and [Leaderboard data](../00-high-level-spec.md#leaderboard-data-real-league-of-legends-results) in [`00-high-level-spec.md`](../00-high-level-spec.md), plus the [ADR log](../adr/README.md).

## Deliverables

| Deliverable | Phase | Done when |
| --- | --- | --- |
| Markdown conversion of this spec | 1 | Every tab exists as its `.md` file in `docs/`, with front matter, passing lint and link checks |
| ADR index upkeep | Ongoing | Weekly check that every merged drift has an ADR; index current |
| Daily progress note | Ongoing | One short page per day in `docs/progress/` |
| Benchmark charts | 4 | Latency-vs-throughput curve per mode, ablation step chart, all drawn from `results/` files |
| Final report | 6 | Chapters below complete; every number traces to a results file |
| Presentation deck and demo script | 6 | Two rehearsals with Joshua, plus a recorded fallback video |

## Interfaces

- **Needs:** results from Aidan and Daniel; EXPLAIN analysis from JC; real-data counts from Ethan; threat model from Xian; frontend from Joshua.
- **Provides:** converted docs, the ADR index, the report, the deck, the demo script.

## Low-level design

### Conversion procedure

1. Export each tab as Markdown and save it under the path in the Document map.
2. Add front matter: `owner`, `status`, `spec_version`, `last_updated`.
3. Replace tab mentions with relative links (for example `../00-high-level-spec.md#ablation-ladder`).
4. Run `markdownlint` and a link checker in CI.
5. From then on, edits happen in the repo through pull requests.

### Final report chapters

1. Problem and thesis
2. System and data (real pro results, synthetic expansion, data rules)
3. Method: two-host setup, ablation ladder, benchmark procedure
4. Results: curves, step-by-step gains, EXPLAIN evidence
5. Discussion: what normalization bought versus indexing and caching; drift recorded in ADRs
6. Threats to validity: synthetic share, single host, CPU quota throttling, no real authentication
7. Conclusion

### Presentation flow

Joshua selected the team's 19 December delivery package on 14 December: report, deck, live demo and fallback recording. Record the fallback on Friday after rehearsal 1.

1. Thesis in one sentence
2. Mode 1 live: a slow channel page and its EXPLAIN plan
3. The ablation ladder chart: which step bought how much
4. Mode 2 and Mode 3 live under load, with the admin console's p95 badge
5. What drifted from the plan, from the [ADR log](../adr/README.md)
6. Lessons and questions

## Tasks by phase

- [x] Mon 14 Dec: convert this spec to Markdown; set up lint and link checks. Every doc is in `docs/` with front matter, and [the docs workflow](../../.github/workflows/docs.yml) runs `markdownlint` and an offline link check on every pull request.
- [ ] Tue 15 Dec: first progress note; report outline. The outline was replaced by the report's 11 sections on 19 December. Progress notes were not kept from 15 to 18 December; the [first note](../progress/2026-12-19.md) is dated 19 December.
- [ ] Wed 16 Dec: report chapters 1 to 3. Drafted on 19 December as sections of the report site.
- [ ] Thu 17 Dec: charts from the first results. The report draws its throughput table and bars from [the final results](../../results/final/SUMMARY.md).
- [ ] Fri 18 Dec: report chapters 4 to 7 and the deck; rehearsal 1; record the fallback video. Report sections drafted on 19 December; deck and demo [outline](../report/presentation-outline.md) drafted; rehearsals and recording not done.
- [ ] Sat 19 Dec: rehearsal 2; deliver
- [ ] Daily: progress note and ADR index check. ADR index checked on 19 December: ADR-0030 added.

## Risks and open questions

- A live demo can fail on the day. Record the fallback video on Friday, after rehearsal 1.
- Results arrive late, from the Thursday overnight run. Write chapters 1 to 3 first and leave result placeholders.
- The team delivery package is decided; instructor-specific submission requirements still need confirmation.
