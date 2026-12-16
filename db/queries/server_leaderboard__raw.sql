SELECT user_id, user_name AS name, mmr, row_number() OVER (ORDER BY mmr DESC, user_id DESC) AS rank FROM player_stats_raw WHERE server_id = $1 ORDER BY mmr DESC, user_id DESC LIMIT $2;
