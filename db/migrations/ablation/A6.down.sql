BEGIN;
DROP INDEX messages_substring_idx;
DROP INDEX player_ratings_rank_idx;
ALTER TABLE messages DROP CONSTRAINT messages_pkey;
ALTER TABLE player_ratings RESET (autovacuum_vacuum_scale_factor, autovacuum_vacuum_cost_limit);
ALTER TABLE messages RESET (autovacuum_vacuum_insert_scale_factor);
COMMIT;
