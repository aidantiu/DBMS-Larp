INSERT INTO match_ingestions (idempotency_key, request) VALUES ($1, $2) ON CONFLICT (idempotency_key) DO NOTHING RETURNING idempotency_key;
