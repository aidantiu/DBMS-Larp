# Xian's First Exercise: Channel 77 Message Query

**Query:** 25 newest messages from channel 77

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, author_id FROM lab_messages
WHERE channel_id = 77
ORDER BY id DESC
LIMIT 25;
```

## Before index

| Metric | Value |
|--------|-------|
| **Scan type** | `Seq Scan on lab_messages` |
| **Sort** | `Sort Key: id DESC`, `Sort Method: quicksort Memory: 26kB` |
| **Execution time** | 0.140 ms |
| **Buffers (runtime)** | shared hit=4 |
| **Buffers (planning)** | shared hit=70 |
| **Rows** | 40 read, 25 returned (filter `channel_id = 77`) |
| **Planning time** | 3.199 ms |

## After index

`CREATE INDEX ON lab_messages (channel_id, id); ANALYZE lab_messages;`

| Metric | Value |
|--------|-------|
| **Scan type** | `Seq Scan on lab_messages` (index not used) |
| **Sort** | `Sort Key: id DESC`, `Sort Method: quicksort Memory: 26kB` |
| **Execution time** | 0.079 ms |
| **Buffers (runtime)** | shared hit=4 |
| **Buffers (planning)** | shared hit=85 read=1 |
| **Rows** | 40 read, 25 returned (filter `channel_id = 77`) |
| **Planning time** | 4.830 ms |
| **Estimated cost** | 1.51 (was 29.75) |

## Output check

Same 25 IDs in the same order, all with `channel_id = 77`: **yes**.

## Finding

The plan did not change: Postgres still runs a Seq Scan plus Sort, because all 40 rows fit in 4 buffer pages and reading them is cheaper than an index lookup. The index therefore did no work here.

- The lower estimated cost comes from `ANALYZE` replacing default row estimates with real statistics, not from the index.
- 0.140 ms to 0.079 ms is run-to-run noise on a cached 4-page table, not an index speedup. Runtime buffers are identical (shared hit=4).
- Planning got slightly slower (3.2 ms to 4.8 ms) because the planner now also considers the index.

## Next test

Repeat on 100K+ rows with channel 77 a small fraction of them. Expect `Index Scan Backward` on `(channel_id, id)` with no Sort node, stopping after 25 rows. Compare runtime buffers, not only execution time.
