SELECT id, server_id, name, category FROM channels WHERE server_id = $1 ORDER BY category NULLS LAST, name, id;
