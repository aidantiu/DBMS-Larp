SELECT id, channel_id, server_id, author_id, author_name, content, created_at FROM messages_raw WHERE server_id = $1 AND content LIKE ('%' || $2::text || '%') ORDER BY id DESC LIMIT $3;
