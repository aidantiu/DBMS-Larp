---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-19
---

# Review of Aidan's Host A export

Analyzed evidence commit `d06091d1cec9b9a43de224141e79314e44e3c8c4` from
[PR #84](https://github.com/aidantiu/DBMS-Larp/pull/84), using the read-only auditor
from [JC's SQL branch at 082ab0d](https://github.com/aidantiu/DBMS-Larp/blob/082ab0d/db/tools/analyze-plans.mjs).
No Host A access, raw-evidence modification or benchmark rerun occurred.

- [Measured SQL chapter for Jerico](../../docs/report/sql-host-a-analysis.md)
- [Full structural audit](plan-audit.json) and [all-plan table](plan-audit.md)
- [Selected plan/workload/monitoring extraction](measured-review.json)
- [Extraction script](extract-review.mjs)
- [Presenter script and Q&A](../../docs/report/jc-sql-presenter-handoff.md)
- [Written report-review status](../../docs/reviews/2026-12-19-jc-report-review.md)

Fourteen ablation captures contain 318 plans across all 13 steps. The auditor
exits 2 because A0 mixed-traffic/A1 captures are dirty and source commits differ.
All expected plans/arguments are present; A1 fails clean provenance rather than
missing files. The common baseline checksum does not prove build equivalence.

The gate's median PASS calculation reproduces from k6, with three passing and
two failing non-invalid runs. Missing official-histogram evidence, two empty
monitoring files, absent migration/restore/space logs and cursor equivalence
still require operator acceptance. Detailed qualifications are in the chapter.

To regenerate, check out the pinned auditor in a separate working tree, then run:

```sh
node /path/to/sql-tree/db/tools/analyze-plans.mjs results/final/ablation \
  --out results/jc-host-a-review-2026-12-19
node results/jc-host-a-review-2026-12-19/extract-review.mjs
```

The first command's exit 2 is the expected incomplete-provenance result, not a
plan-parser failure. The extraction script reads only saved artifacts. It never
connects to PostgreSQL or overwrites Aidan's original files.
