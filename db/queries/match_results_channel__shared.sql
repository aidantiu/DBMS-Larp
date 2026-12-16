SELECT id FROM channels WHERE server_id = $1 AND name = 'match-results' ORDER BY id LIMIT 1;
