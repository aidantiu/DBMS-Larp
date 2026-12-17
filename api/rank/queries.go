package rank

// SQL text of JC's named queries (db/queries/<name>.sql), copied byte for byte so
// the API runs exactly what /explain and run-step.sh measure. TestQueriesMatchFiles
// fails if a file in db/queries changes and this copy does not.
//
// Variant per step, from db/queries/manifest.json:
//
//	player_rank         raw A0..A5, sql A6..A10, buckets A11
//	page_ranks          raw A4..A5, sql A6..A10, buckets A11 (none before A4: N+1)
//	server_leaderboard  raw A0..A5, sql A6..A11
var queryFiles = map[string]string{
	"player_rank__raw.sql":        playerRankRaw,
	"player_rank__sql.sql":        playerRankSQL,
	"player_rank__buckets.sql":    playerRankBuckets,
	"page_ranks__raw.sql":         pageRanksRaw,
	"page_ranks__sql.sql":         pageRanksSQL,
	"page_ranks__buckets.sql":     pageRanksBuckets,
	"server_leaderboard__raw.sql": leaderboardRaw,
	"server_leaderboard__sql.sql": leaderboardSQL,
}

const (
	playerRankRaw     = `SELECT user_id, mmr, rank FROM (SELECT user_id, mmr, row_number() OVER (ORDER BY mmr DESC, user_id DESC) AS rank FROM player_stats_raw WHERE server_id = $1) ranked WHERE user_id = $2;`
	playerRankSQL     = `SELECT p.user_id, p.mmr, 1 + (SELECT count(*) FROM player_ratings r WHERE r.server_id = p.server_id AND (r.mmr, r.user_id) > (p.mmr, p.user_id)) AS rank FROM player_ratings p WHERE p.server_id = $1 AND p.user_id = $2;`
	playerRankBuckets = `SELECT p.user_id, p.mmr, 1 + COALESCE((SELECT sum(players) FROM rating_buckets b WHERE b.server_id = p.server_id AND b.bucket > p.mmr / 25), 0)::bigint + (SELECT count(*) FROM player_ratings r WHERE r.server_id = p.server_id AND r.mmr <= CASE WHEN p.mmr / 25 < 0 THEN (p.mmr / 25)::bigint * 25 WHEN p.mmr / 25 = 0 THEN 24 ELSE (p.mmr / 25)::bigint * 25 + 24 END AND (r.mmr, r.user_id) > (p.mmr, p.user_id)) AS rank FROM player_ratings p WHERE p.server_id = $1 AND p.user_id = $2;`

	pageRanksRaw     = `SELECT user_id, mmr, rank FROM (SELECT user_id, mmr, row_number() OVER (ORDER BY mmr DESC, user_id DESC) AS rank FROM player_stats_raw WHERE server_id = $1) ranked WHERE user_id = ANY($2) ORDER BY user_id;`
	pageRanksSQL     = `SELECT user_id, mmr, rank FROM (SELECT user_id, mmr, row_number() OVER (ORDER BY mmr DESC, user_id DESC) AS rank FROM player_ratings WHERE server_id = $1) ranked WHERE user_id = ANY($2) ORDER BY user_id;`
	pageRanksBuckets = `SELECT p.user_id, p.mmr, 1 + COALESCE((SELECT sum(players) FROM rating_buckets b WHERE b.server_id = p.server_id AND b.bucket > p.mmr / 25), 0)::bigint + (SELECT count(*) FROM player_ratings r WHERE r.server_id = p.server_id AND r.mmr <= CASE WHEN p.mmr / 25 < 0 THEN (p.mmr / 25)::bigint * 25 WHEN p.mmr / 25 = 0 THEN 24 ELSE (p.mmr / 25)::bigint * 25 + 24 END AND (r.mmr, r.user_id) > (p.mmr, p.user_id)) AS rank FROM player_ratings p WHERE p.server_id = $1 AND p.user_id = ANY($2) ORDER BY p.user_id;`

	leaderboardRaw = `SELECT user_id, user_name AS name, mmr, row_number() OVER (ORDER BY mmr DESC, user_id DESC) AS rank FROM player_stats_raw WHERE server_id = $1 ORDER BY mmr DESC, user_id DESC LIMIT $2;`
	leaderboardSQL = `SELECT p.user_id, u.name, p.mmr, row_number() OVER (ORDER BY p.mmr DESC, p.user_id DESC) AS rank FROM player_ratings p JOIN users u ON u.id = p.user_id WHERE p.server_id = $1 ORDER BY p.mmr DESC, p.user_id DESC LIMIT $2;`
)
