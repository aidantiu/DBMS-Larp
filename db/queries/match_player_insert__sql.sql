INSERT INTO match_players (match_id,user_id,team,mmr_before,mmr_after) VALUES ($1,$2,$3,$4,$5) RETURNING user_id;
