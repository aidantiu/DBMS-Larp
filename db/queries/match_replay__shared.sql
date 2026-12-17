SELECT request, result FROM match_ingestions WHERE idempotency_key = $1;
