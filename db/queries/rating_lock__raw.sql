SELECT user_id, mmr FROM player_stats_raw WHERE server_id = $1 AND user_id = ANY($2) ORDER BY user_id FOR UPDATE;
