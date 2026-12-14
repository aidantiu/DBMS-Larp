---
owner: Jerico
status: Accepted
spec_version: 2
last_updated: 2026-12-14
---

# First exercise: read a query plan (11 minutes)

Goal: prove your setup works, learn the evidence workflow, and hand a result to a teammate. This is the workflow used for every change in the project.

## Timeline

| Time | Step | You record |
| --- | --- | --- |
| 0 to 2 min | Load the local database | `DBMS-First-Query.sql` ran, PostgreSQL version |
| 2 to 5 min | Run the baseline query | Scan type, sort, execution time, rows, buffers |
| 5 to 8 min | Add the index and rerun | Plan changes, same IDs in the same order |
| 8 to 11 min | Peer review | Both plans, one finding, the next proposed test |

## Steps

1. Finish [Local setup](02-local-setup.md) and run the exercise script in `psql`.
2. Run your assigned query below with the plan output on.

   ```sql
   EXPLAIN (ANALYZE, BUFFERS)
   SELECT id, author_id
   FROM lab_messages
   WHERE channel_id = 42
   ORDER BY id DESC
   LIMIT 50;
   ```

   Note the scan type, whether there is a sort, how many rows were discarded, `Buffers`, and `Execution Time`. Also save the 50 IDs.

3. Add the index and rerun.

   ```sql
   CREATE INDEX ON lab_messages (channel_id, id);
   ANALYZE lab_messages;
   ```

4. Compare. The index should let Postgres read 50 rows in order and stop, with no sort. The 50 IDs must match step 2.
5. Hand off to your reviewer using the record below.

## Assigned queries

| Member | Query | Review question |
| --- | --- | --- |
| Joshua | Newest 50 messages in channel 42 | Can the plan stop after 50 rows? |
| Aidan | Latest 50 messages in channel 77 | How many pages does the query touch? |
| JC | History after skipping 20,000 messages | What work remains after adding an index? |
| Ethan | Recent messages by author 123 | Does an author index avoid scanning the feed? |
| James Russel | Older messages before ID 250000 | Does the cursor exclude the boundary row? |
| Daniel | Top 100 players in server 7 | Do equal scores follow the user ID tie-break? |
| Xian | 25 messages from channel 77 | Do all 25 rows belong to channel 77? |
| Jerico | A keyword within channel 42 | Which plan detail best explains the timing? |

## Handoff record

Copy this into your message or pull request description.

```markdown
**Query:** <name or SQL>
**Command:** <exact EXPLAIN command>
**Before:** scan type, sort, buffers, execution time
**After:** scan type, sort, buffers, execution time
**Output check:** same N IDs in the same order (yes or no)
**Finding:** <one sentence>
**Next test:** <one proposed follow-up>
```

The reviewer checks that the output matches, compares buffers and times, and confirms the finding. "It's faster" is not a finding. Say what changed in the plan.

## Sample

James Russel tests an index on `(channel_id, id)` for the 50 messages before ID 250000 in channel 42. Joshua checks that the same 50 IDs come back in the same order, all below 250000, and compares buffer reads and execution times.

## Afterwards

Read your own file in [docs/roles/](../roles/README.md) and check the **Tasks by phase** list. Anything unclear goes to the owner of that area, or to Joshua.
