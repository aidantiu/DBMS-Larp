SELECT id, channel_id, server_id, author_id, author_name, content, created_at FROM messages_raw WHERE channel_id = $1 ORDER BY id DESC LIMIT ($2::integer + 1);
