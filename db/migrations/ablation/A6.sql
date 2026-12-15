BEGIN;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
ALTER TABLE messages ADD CONSTRAINT messages_pkey PRIMARY KEY (channel_id, id);
CREATE INDEX player_ratings_rank_idx ON player_ratings (server_id, mmr, user_id);
CREATE INDEX messages_substring_idx ON messages USING gin (content gin_trgm_ops);
ALTER TABLE player_ratings SET (autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_cost_limit = 1000);
ALTER TABLE messages SET (autovacuum_vacuum_insert_scale_factor = 0.05);
COMMIT;
