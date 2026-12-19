---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-18
---

# Full-seed SQL evidence: collection and analysis handoff

## Current status

[PR #61](https://github.com/aidantiu/DBMS-Larp/pull/61) supplies the deterministic synthetic-only fallback. Aidan reports that Host A is loaded, paired validation passes, `messages_raw` has 33.1% estimated dead tuples and the A0 physical baseline is captured. [Issue #13 is closed](https://github.com/aidantiu/DBMS-Larp/issues/13); [#20 remains open](https://github.com/aidantiu/DBMS-Larp/issues/20#issuecomment-7842098418) for full-seed plans, heap fetches, partitioning and write-cost conclusions. The real Oracle's Elixir/Leaguepedia import and Redis bootstrap remain separate unfinished work in #14. All fallback results must disclose synthetic provenance.

No full-seed run-scoped EXPLAIN directories or migration timing logs were available in the published repository when this handoff was prepared. An audit of that inventory found zero run bundles and missing coverage for all 13 Must steps. This is an inventory result, not a failed Host A experiment or a claim that Aidan has not run them. Host A SSH and snapshot operations are Aidan-owned; JC has not restored, reseeded or changed that environment.

## Corrections before comparing deep history

`seeder/args.sh` selected its exclusive cursor at OFFSET 20,000. Since keyset history uses `id < before`, that selected a window one row later than OFFSET page 401 (`limit=50`). The generator now selects the preceding row at OFFSET 19,999. A local PostgreSQL 17.12 reproduction failed before the correction and passed afterward, with all 51 rows including the pagination sentinel matching exactly.

The already committed `db/queries/full-seed/channel_history__raw.args` and `channel_history__sql.args` were generated before this correction. Their replacement cursor cannot safely be calculated by adding one to a Snowflake: IDs have gaps and the bloat phase deletes messages. Aidan must regenerate reviewed overrides against the intended restored dataset. Keep old run arguments with their original plans; do not rewrite historical evidence.

At an agreed idle window on Host A, with the intended dataset already prepared and the corrected generator reviewed:

```sh
mkdir -p .local/jc-full-seed-args
seeder/args.sh .local/jc-full-seed-args
diff -u db/queries/full-seed/channel_history__raw.args .local/jc-full-seed-args/channel_history__raw.args
diff -u db/queries/full-seed/channel_history__sql.args .local/jc-full-seed-args/channel_history__sql.args
```

Review the whole generated directory before selecting it through `QUERY_ARGS_DIR`. This command only reads the existing dataset and writes argument files; it does not restore or migrate a database. Do not run it during another measured workload. Preserve the dataset identity and include the exact selected arguments with every plan.

## Operator plan timeout

The harness still defaults to 30,000 ms per EXPLAIN statement. Aidan reported A0 page/search operations taking 98/59 seconds, but those operation timings alone do not establish the runtime of each individual SQL plan. If an actual EXPLAIN times out, the operator can select a bounded budget with `EXPLAIN_TIMEOUT_MS` (1,000 through 600,000 ms). For example, `EXPLAIN_TIMEOUT_MS=180000` selects three minutes. The value is validated before remote work and saved as `explain_timeout_ms` in each bundle's metadata. Failed or malformed plans remain fatal.

This setting belongs only to Aidan's operator harness. The network-facing `/explain` endpoint retains its 30-second timeout, identity/rate limits, allowlist and rollback behavior. Do not use a larger budget to relabel an incomplete or timed-out plan as complete. Preserve the failure and rerun evidence separately.

The existing `run-step.sh` changes physical state through baseline restoration and migrations. Aidan chooses the maintenance window and runs only the missing steps; JC should first analyze already available files. Avoid launching an entire ladder merely to export completed plans.

## Files JC needs from Aidan

Send a private archive or accessible directory preserving the `results/` layout:

- Each available `results/<step-or-mode>/explain/<run-id>/` directory, including `metadata.json`, `queries.json`, every named plan JSON and its `.args` file. Include A0, A1, A1b, A2, A3, A4, A5, A6, A7, A8, A8b, A10 and A11 where available. Mode aliases are acceptable when metadata records the physical step.
- Corresponding `results/<step-or-mode>/<run-id>.invalid` markers, load summaries and Prometheus snapshots. Preserve invalid runs and identify partial collections.
- Baseline identity, synthetic seed/version/scale, actual PostgreSQL image/settings/quotas, raw table statistics/sizes, and the cold-reset/warm-up procedure used for those runs.
- Restore and A6/A8 build timing logs, disk/space observations, plus A10/A11 Match Burst and write-latency results. Include run IDs, timestamps and any competing workload.

Do not include `.env`, signing/Grafana credentials, SSH material, seed CSVs, PostgreSQL data directories or cluster snapshot archives. The database remains with Aidan; query/result artifacts are sufficient for this handoff. No request was sent to another person by this change.

## Analyze the saved bundles

The [read-only auditor](../../db/tools/analyze-plans.mjs) consumes existing `run-step.sh` bundles without database or SSH access:

```sh
node db/tools/analyze-plans.mjs PATH_TO_EXPORTED_RESULTS --out .local/full-seed-analysis
```

It writes `plan-audit.json` and `plan-audit.md`. Exit 0 means the requested structural coverage is complete; exit 2 flags missing/malformed/dirty/invalid or inconsistent evidence; exit 1 is an input/usage failure. `--steps A7,A8,A10,A11` can inspect an explicitly limited subset, but the report still says that all Must steps are incomplete. Original input files are preserved.

The report retains per-scan rows/loops and heap-fetch counters, root buffers, observed/executed message partitions, removed subplans, sorts and reported trigger costs. It does not sum parent/child buffers, multiply reported heap-fetch counters by loops, or invent missing counters as zero. Different baseline hashes, source commits, argument sets and captured registries are flagged for review rather than silently merged. Old captures without a recorded timeout keep that field unknown.

Validation: nine auditor regression tests passed; the parser also read all 296 existing PostgreSQL fixture plans. The cursor correction was checked against a separate disposable fixture database. Local harness tests verified the default/overridden recorded timeout, rejection of unsafe/out-of-range values before remote work, and retained fatal behavior for failed/malformed plans. Those harness tests use SSH/runner stubs and contact no host. These checks validate the tooling and boundary correction, not full-seed outcomes.

## Completion criteria for #20 and Jerico's report

1. Trace every analyzed plan to its step, source commit, dataset/baseline, exact arguments and run validity. Fill the missing-step matrix and retain collection failures explicitly.
2. Review channel/index/keyset changes, actual heap fetches and buffers, A7's changed search semantics, and A8's observed partition activity. Neutral or negative findings are valid. Do not claim partition pruning from the table definition alone.
3. Compare A10/A11 write workloads with measured concurrency/latency/deadlocks and the server-lock protocol. Rolled-back EXPLAIN trigger times are diagnostics, not commit cost or endpoint throughput.
4. Record actual baseline restore and A6/A8 build times/space; state what was measured versus inferred from logs. Keep OS cache and PostgreSQL shared-buffer reset claims distinct.
5. Give Jerico a concise analysis with raw artifact references and synthetic-data disclosure. Gate comparisons use Accepted [ADR-0030](../adr/0030-slo-p95-200-p99-400.md): server p95 under 200 ms and p99 under 400 ms, with the unchanged throughput/error and validity rules. Individual plan execution time is not an HTTP latency percentile.

The tool never establishes full-seed or benchmark acceptance automatically. PostgreSQL's [EXPLAIN documentation](https://www.postgresql.org/docs/17/using-explain.html) and [partition-pruning documentation](https://www.postgresql.org/docs/17/ddl-partitioning.html#DDL-PARTITION-PRUNING) explain the counter and pruning interpretation. #20 stays open until the actual run evidence supports its remaining criterion.
