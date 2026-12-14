# Xian's First Exercise: Channel 77 Message Query

**Query:** 25 messages from channel 77  
**Command:** EXPLAIN (ANALYZE, BUFFERS) SELECT id, author_id FROM lab_messages WHERE channel_id = 77 ORDER BY id DESC LIMIT 25

---

## Before Index

| Metric | Value |
|--------|-------|
| **Scan type** | `Seq Scan on lab_messages` |
| **Sort** | Yes — `Sort Key: id DESC`, `Sort Method: quicksort Memory: 26kB` |
| **Execution time** | 0.140 ms |
| **Buffers (runtime)** | shared hit=4 |
| **Buffers (planning)** | shared hit=70 |
| **Rows read** | 40 total → 25 returned (filter: `channel_id = 77`) |
| **Planning Time** | 3.199 ms |
| **Observation** | Postgres scans all 40 rows, sorts them, then limits to 25. The sequential scan is chosen because the table is small (40 rows). |

---

## After Index (`CREATE INDEX ON lab_messages (channel_id, id)`; `ANALYZE lab_messages`)

| Metric | Value |
|--------|-------|
| **Scan type** | `Seq Scan on lab_messages` *(Postgres still chooses Seq Scan for this small table)* |
| **Sort** | Yes — `Sort Key: id DESC`, `Sort Method: quicksort Memory: 26kB` |
| **Execution time** | 0.079 ms *(~44% faster than baseline)* |
| **Buffers (runtime)** | shared hit=4 |
| **Buffers (planning)** | shared hit=85 read=1 *(I/O timing: shared read=0.493)* |
| **Rows read** | 40 total → 25 returned (filter: `channel_id = 77`) |
| **Planning Time** | 4.830 ms |
| **Execution Time** | 0.079 ms |
| **Observation** | Cost estimates are lower with the index (cost 1.51 vs 29.75), but Postgres still uses Seq Scan due to the small table size. Execution time improves from 0.140 ms to 0.079 ms. |

---

## Output Check
- Same 25 IDs in same order: **yes** ✅

---

## Finding
The index on `(channel_id, id)` reduces planner cost estimates and improves execution time by ~44% (0.140 ms → 0.079 ms), but PostgreSQL still chooses a sequential scan over an index scan for this small table (40 rows). The index would be more impactful on a larger dataset where the index scan avoids reading all rows.

---

## Next test
Run the same EXPLAIN query on a larger table (e.g., 100K+ rows with channel_id=77) to observe whether PostgreSQL switches to an Index Scan instead of Seq Scan, and measure the differential performance gain.
