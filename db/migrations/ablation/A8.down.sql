BEGIN;
LOCK TABLE messages IN ACCESS EXCLUSIVE MODE;
CREATE TABLE messages_next (LIKE messages INCLUDING DEFAULTS INCLUDING GENERATED INCLUDING CONSTRAINTS)
WITH (autovacuum_vacuum_insert_scale_factor = 0.05);
INSERT INTO messages_next (channel_id, id, author_id, content, created_at)
SELECT channel_id, id, author_id, content, created_at FROM messages;
DROP TABLE messages;
ALTER TABLE messages_next RENAME TO messages;
ALTER TABLE messages ADD CONSTRAINT messages_pkey PRIMARY KEY (channel_id, id);
ALTER TABLE messages ADD FOREIGN KEY (channel_id) REFERENCES channels(id);
ALTER TABLE messages ADD FOREIGN KEY (author_id) REFERENCES users(id);
CREATE INDEX messages_fts_idx ON messages USING gin (content_tsv) WITH (fastupdate = on, gin_pending_list_limit = 1024);
COMMIT;
