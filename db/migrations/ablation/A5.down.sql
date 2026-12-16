BEGIN;
DROP INDEX messages_raw_search_idx;
-- Keep the extension: it is shared infrastructure, not a workload index.
COMMIT;
