UPDATE player_stats_raw SET mmr = $3 WHERE server_id = $1 AND user_id = $2 RETURNING user_id, mmr;
