BEGIN;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX messages_raw_search_idx ON messages_raw USING gin (content gin_trgm_ops);
COMMIT;
