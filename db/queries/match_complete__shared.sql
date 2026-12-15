UPDATE match_ingestions SET result = $2 WHERE idempotency_key = $1 AND result IS NULL RETURNING result;
