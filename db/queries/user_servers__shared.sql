SELECT s.id, s.name FROM server_members sm JOIN servers s ON s.id = sm.server_id WHERE sm.user_id = $1 AND ($2::bigint IS NULL OR s.id > $2) ORDER BY s.id LIMIT ($3::integer + 1);
