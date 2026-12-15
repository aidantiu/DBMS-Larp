SELECT user_id, mmr, rank FROM (SELECT user_id, mmr, row_number() OVER (ORDER BY mmr DESC, user_id DESC) AS rank FROM player_stats_raw WHERE server_id = $1) ranked WHERE user_id = $2;
