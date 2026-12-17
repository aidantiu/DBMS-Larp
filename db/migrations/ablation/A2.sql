BEGIN;
CREATE INDEX messages_raw_page_idx ON messages_raw (channel_id, id);
CREATE INDEX player_stats_raw_rank_idx ON player_stats_raw (server_id, mmr, user_id);
COMMIT;
