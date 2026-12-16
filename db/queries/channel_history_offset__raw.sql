SELECT id, channel_id, server_id, author_id, author_name, content, created_at FROM messages_raw WHERE channel_id = $1 ORDER BY id DESC LIMIT ($3::integer + 1) OFFSET (($2::bigint - 1) * $3::integer);
