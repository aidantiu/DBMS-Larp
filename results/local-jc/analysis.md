---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-15
---

# Local plan analysis for the report handoff

Source: `explain.json`, generated locally by the SQL suite (not committed; see the README in this directory). This is a 25,200-message development fixture on native PostgreSQL 17.11, not a full-seed benchmark or a result under the pinned container limits. The schema/lock protocol still requires [ADR-0029](../../docs/adr/0029-sql-delivery-and-reproducible-ablation.md) review.

## Findings supported by the saved plans

- A0's latest-page plan scans and sorts raw messages. A2 can use the `(channel_id,id)` B-tree in reverse order and stop after the 51-row sentinel window. The HTTP handler must trim that final row.
- Deep OFFSET still walks skipped index entries after A2. The committed OFFSET page 401 and keyset cursor samples identify the same 51-row window after 20,000 messages; the integration suite checks their complete ordered rows. A3 can constrain the index with the exclusive cursor rather than discard the preceding rows.
- Raw rank queries retain a server-wide window, while normalized single-player ranks use an index-assisted exact range count. A11 combines bucket counts with the exact greater tuple count inside the player's bucket. Correctness was also checked across equal MMR, negative MMR and integer extremes.
- An `Index Only Scan` node is not proof of zero heap access. Saved rank plans include heap fetches after rolled-back write EXPLAINs, which can change visibility-map state even though logical row updates are rolled back. Report each plan's actual heap fetches and buffers; do not infer them from the node name.
- A8's channel-filtered reads can prune to one message partition. Guild-wide search can still visit many partitions; hash partitioning by channel does not imply pruning by server. Small-fixture plans sometimes choose a bitmap scan and explicit sort instead of an ordered index scan. This does not establish a partitioning speedup.
- A7 changes search semantics. The fixture includes both `baron` and `baroness`; substring and full-text responses intentionally differ. Do not present their timing difference as an equivalent-results optimization.

## Limits and next evidence

Plans were collected sequentially in an integration suite with mixed cache/visibility-map state, not by the cold-snapshot benchmark protocol. Buffers and plan shapes explain local behavior, while elapsed times are diagnostics only. The fixture burst proves transactional/bucket correctness under the tested two-client lock protocol; it does not establish 200 matches/s or the 1,000 RPS gate.

Aidan and Ethan still need the approved full seed, measured raw dead tuples, verified physical baseline restoration, full-size migration build times/space/write delays, and real k6/Prometheus results. Compare A10 and A11 write cost, because the A11 server lock serializes rating mutations within a server. Keep neutral/negative partition and bucket findings in the report. Use the accepted server-side p95/error targets from [ADR-0025](../../docs/adr/0025-realistic-latency-targets.md); do not substitute client-side k6 latency.
