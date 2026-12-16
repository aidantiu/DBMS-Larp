BEGIN;
DROP INDEX messages_fts_idx;
ALTER TABLE messages DROP COLUMN content_tsv;
CREATE INDEX messages_substring_idx ON messages USING gin (content gin_trgm_ops);
COMMIT;
