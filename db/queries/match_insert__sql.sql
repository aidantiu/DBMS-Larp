INSERT INTO matches (id, server_id, idempotency_key, created_at, is_synthetic, source, source_game_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id;
