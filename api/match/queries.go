package match

// SQL text of JC's named write queries (db/queries/<name>.sql), copied byte for
// byte; TestQueriesMatchFiles catches drift. Raw variants run in A0..A5,
// normalized ones from A6 (db/queries/manifest.json).
var queryFiles = map[string]string{
	"match_claim__shared.sql":           qClaim,
	"match_replay__shared.sql":          qReplay,
	"match_complete__shared.sql":        qComplete,
	"rating_server_lock__shared.sql":    qServerLock,
	"match_results_channel__shared.sql": qResultsChannel,
	"user_name__shared.sql":             QUserName,
	"server_exists__shared.sql":         QServerExists,
	"rating_lock__raw.sql":              qLockRaw,
	"rating_lock__sql.sql":              qLockSQL,
	"rating_lock__buckets.sql":          qLockSQL,
	"rating_update__raw.sql":            qUpdateRaw,
	"rating_update__sql.sql":            qUpdateSQL,
	"rating_update__buckets.sql":        qUpdateSQL,
	"match_insert__raw.sql":             qMatchRaw,
	"match_insert__sql.sql":             qMatchSQL,
	"match_player_insert__raw.sql":      qPlayerRaw,
	"match_player_insert__sql.sql":      qPlayerSQL,
	"message_insert__raw.sql":           qMessageRaw,
	"message_insert__sql.sql":           qMessageSQL,
}

const (
	qClaim      = `INSERT INTO match_ingestions (idempotency_key, request) VALUES ($1, $2) ON CONFLICT (idempotency_key) DO NOTHING RETURNING idempotency_key;`
	qReplay     = `SELECT request, result FROM match_ingestions WHERE idempotency_key = $1;`
	qComplete   = `UPDATE match_ingestions SET result = $2 WHERE idempotency_key = $1 AND result IS NULL RETURNING result;`
	qServerLock = `SELECT lock_rating_server($1);`

	qResultsChannel = `SELECT id FROM channels WHERE server_id = $1 AND name = 'match-results' ORDER BY id LIMIT 1;`
	// Exported for the leaderboard handler so its reads stay under TestQueriesMatchFiles.
	QUserName     = `SELECT name FROM users WHERE id = $1;`
	QServerExists = `SELECT 1 AS found FROM servers WHERE id = $1;`

	qLockRaw   = `SELECT user_id, mmr FROM player_stats_raw WHERE server_id = $1 AND user_id = ANY($2) ORDER BY user_id FOR UPDATE;`
	qLockSQL   = `SELECT user_id, mmr FROM player_ratings WHERE server_id = $1 AND user_id = ANY($2) ORDER BY user_id FOR UPDATE;`
	qUpdateRaw = `UPDATE player_stats_raw SET mmr = $3 WHERE server_id = $1 AND user_id = $2 RETURNING user_id, mmr;`
	qUpdateSQL = `UPDATE player_ratings SET mmr = $3 WHERE server_id = $1 AND user_id = $2 RETURNING user_id, mmr;`

	qMatchRaw  = `INSERT INTO matches_raw (id, server_id, server_name, idempotency_key, created_at, is_synthetic, source, source_game_id, raw) SELECT $1, s.id, s.name, $3, $4, $5, $6, $7, '{"players":[]}'::jsonb FROM servers s WHERE s.id = $2 RETURNING id;`
	qMatchSQL  = `INSERT INTO matches (id, server_id, idempotency_key, created_at, is_synthetic, source, source_game_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id;`
	qPlayerRaw = `UPDATE matches_raw SET raw = jsonb_set(raw, '{players}', COALESCE(raw->'players', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('user_id', $2::bigint::text, 'team', $3::smallint, 'mmr_before', $4::integer, 'mmr_after', $5::integer))) WHERE id = $1 RETURNING $2::bigint AS user_id;`
	qPlayerSQL = `INSERT INTO match_players (match_id,user_id,team,mmr_before,mmr_after) VALUES ($1,$2,$3,$4,$5) RETURNING user_id;`

	qMessageRaw = `INSERT INTO messages_raw (channel_id, id, server_id, author_id, channel_name, server_name, author_name, content, created_at) SELECT c.id, $2, c.server_id, u.id, c.name, s.name, u.name, $4, $5 FROM channels c JOIN servers s ON s.id = c.server_id JOIN server_members sm ON sm.server_id = c.server_id AND sm.user_id = $3 JOIN users u ON u.id = sm.user_id WHERE c.id = $1 RETURNING id, channel_id, author_id, content, created_at;`
	qMessageSQL = `INSERT INTO messages (channel_id, id, author_id, content, created_at) SELECT c.id, $2, $3, $4, $5 FROM channels c JOIN server_members sm ON sm.server_id = c.server_id AND sm.user_id = $3 WHERE c.id = $1 RETURNING id, channel_id, author_id, content, created_at;`
)
