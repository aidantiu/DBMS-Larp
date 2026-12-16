-- VACUUM FULL cannot run inside BEGIN. The harness marks the transition dirty first.
VACUUM (FULL, ANALYZE) messages_raw;
VACUUM (FULL, ANALYZE) player_stats_raw;
VACUUM (FULL, ANALYZE) matches_raw;
BEGIN;
ALTER TABLE messages_raw SET (autovacuum_enabled = true, autovacuum_vacuum_insert_scale_factor = 0.05);
ALTER TABLE player_stats_raw SET (autovacuum_enabled = true, autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_cost_limit = 1000);
ALTER TABLE matches_raw SET (autovacuum_enabled = true);
COMMIT;
