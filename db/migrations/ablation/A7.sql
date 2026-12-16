BEGIN;
DROP INDEX messages_substring_idx;
ALTER TABLE messages ADD COLUMN content_tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED;
CREATE INDEX messages_fts_idx ON messages USING gin (content_tsv) WITH (fastupdate = on, gin_pending_list_limit = 1024);
COMMIT;
