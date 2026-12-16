---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-15
---

# Local SQL fixture evidence

These files are correctness and plan-shape evidence from an isolated native PostgreSQL 17.11 test cluster. They are **not benchmark results**, the approved full seed, a Docker 17.12 result, or Host A gate evidence.

- `validation.json`: runtime version, checks and 10,000-match fixture burst result.
- `explain.json` (generated locally, not committed): JSON ANALYZE/BUFFERS plans for every applicable named query at every Must step, with variant filenames and SQL-literal fixture arguments. Write plans were rolled back.

Regenerate intentionally using `SQL_EVIDENCE_DIR=results/local-jc` with the [SQL integration suite](../../db/README.md#validation). Timings are local diagnostics; compare buffers/plan shape and do not extrapolate throughput from them. Cold physical snapshot/restore, full-seed sizes and seed-bloat threshold are not validated by this native SQL suite. Required owner reviews and runtime acceptances remain in [ADR-0029](../../docs/adr/0029-sql-delivery-and-reproducible-ablation.md).
