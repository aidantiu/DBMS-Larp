BEGIN;
LOCK TABLE messages IN ACCESS EXCLUSIVE MODE;
CREATE TABLE messages_next (LIKE messages INCLUDING DEFAULTS INCLUDING GENERATED INCLUDING CONSTRAINTS) PARTITION BY HASH (channel_id);
DO $$ BEGIN
    FOR i IN 0..15 LOOP
        EXECUTE format('CREATE TABLE messages_p%s PARTITION OF messages_next FOR VALUES WITH (MODULUS 16, REMAINDER %s) WITH (autovacuum_vacuum_insert_scale_factor = 0.05)', lpad(i::text, 2, '0'), i);
    END LOOP;
END $$;
INSERT INTO messages_next (channel_id, id, author_id, content, created_at)
SELECT channel_id, id, author_id, content, created_at FROM messages;
DROP TABLE messages;
ALTER TABLE messages_next RENAME TO messages;
ALTER TABLE messages ADD CONSTRAINT messages_pkey PRIMARY KEY (channel_id, id);
ALTER TABLE messages ADD FOREIGN KEY (channel_id) REFERENCES channels(id);
ALTER TABLE messages ADD FOREIGN KEY (author_id) REFERENCES users(id);
CREATE INDEX messages_fts_idx ON messages USING gin (content_tsv);
DO $$ DECLARE r record; BEGIN
    FOR r IN SELECT indexrelid::regclass AS idx FROM pg_index WHERE indrelid IN (SELECT inhrelid FROM pg_inherits WHERE inhparent = 'messages'::regclass) AND indexrelid IN (SELECT inhrelid FROM pg_inherits WHERE inhparent = 'messages_fts_idx'::regclass) LOOP
        EXECUTE format('ALTER INDEX %s SET (fastupdate = on, gin_pending_list_limit = 1024)', r.idx);
    END LOOP;
END $$;
COMMIT;
