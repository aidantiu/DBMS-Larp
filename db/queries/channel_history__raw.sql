SELECT id, channel_id, server_id, author_id, author_name, content, created_at FROM messages_raw WHERE channel_id = $1 AND id < $2 ORDER BY id DESC LIMIT ($3::integer + 1);
