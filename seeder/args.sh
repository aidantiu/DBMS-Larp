#!/usr/bin/env bash
# Writes full-seed .args overrides (same basenames as db/queries/*.args) from the
# loaded seed: the hottest channel, its server and its most active authors.
# Run after load.sh on Host A. Usage: seeder/args.sh OUT_DIR
set -euo pipefail

out=${1:?usage: seeder/args.sh OUT_DIR}
pg=${PG_CONTAINER:-dbms-sut-postgres-1}
mkdir -p "$out"

q() { docker exec -i "$pg" psql -X -At -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-dbms}" -d "${POSTGRES_DB:-dbms}" -c "$1"; }

ch=$(q "SELECT channel_id FROM messages GROUP BY channel_id ORDER BY count(*) DESC, channel_id LIMIT 1")
srv=$(q "SELECT server_id FROM channels WHERE id = $ch")
read -r u1 u2 < <(q "SELECT string_agg(author_id::text, ' ') FROM (SELECT author_id FROM messages WHERE channel_id = $ch
  GROUP BY author_id ORDER BY count(*) DESC, author_id LIMIT 2) a")
# A before-ID about 20,000 messages deep, matching the fixture's deep-history probe.
before=$(q "SELECT id FROM messages WHERE channel_id = $ch ORDER BY id DESC OFFSET 20000 LIMIT 1")
nonmember=$(q "SELECT id FROM users u WHERE NOT EXISTS (SELECT FROM server_members m WHERE m.server_id = $srv AND m.user_id = u.id) ORDER BY id LIMIT 1")
mid=$(q "SELECT id FROM matches WHERE server_id = $srv ORDER BY id DESC LIMIT 1")
key=$(q "SELECT idempotency_key FROM matches WHERE id = $mid")
# A server member who did not play that match, so the insert would not hit the primary key.
outsider=$(q "SELECT user_id FROM server_members m WHERE server_id = $srv AND NOT EXISTS
  (SELECT FROM match_players p WHERE p.match_id = $mid AND p.user_id = m.user_id) ORDER BY user_id LIMIT 1")
mmr=$(q "SELECT mmr FROM player_ratings WHERE server_id = $srv AND user_id = $u1")

w() { printf '%s\n' "$2" > "$out/$1.args"; }
pair="ARRAY[$u1,$u2]::bigint[]"
w channel_context__shared "$ch"
for v in raw sql; do
  w channel_history__$v "$ch, $before, 50"
  w channel_oldest__$v "$ch, 50"
  w channel_page__$v "$ch, 50"
  w match_insert__$v "1889000000000000001, $srv, 'explain-match', '2026-12-15T00:00:00Z'::timestamptz, true, 'synthetic', NULL"
  w match_player_insert__$v "$mid, $outsider, 1, $mmr, $((mmr + 16))"
  w message_insert__$v "$ch, 1889234567890123456, $u1, 'explain message', '2026-12-15T00:00:00Z'::timestamptz"
  w server_leaderboard__$v "$srv, 100"
done
w channel_history_offset__raw "$ch, 401, 50"
w current_user__shared "$u1"
w match_claim__shared "'explain-new', '{\"server_id\":\"$srv\"}'::jsonb"
w match_complete__shared "'explain-new', '{\"id\":\"1889000000000000001\"}'::jsonb"
w match_replay__shared "'$key'"
w match_results_channel__shared "$srv"
w message_batch_members__sql "ARRAY[$ch,$ch]::bigint[], ARRAY[$u1,$nonmember]::bigint[]"
for v in buckets raw sql; do
  w page_ranks__$v "$srv, $pair"
  w player_rank__$v "$srv, $u1"
  w rating_lock__$v "$srv, $pair"
  w rating_update__$v "$srv, $u1, $((mmr + 25))"
done
w rating_server_lock__shared "$srv"
w server_channels__shared "$srv"
w server_exists__shared "$srv"
for v in fts guild raw substring; do w server_search__$v "$srv, 'baron', 25"; done
w user_name__shared "$u1"
w user_servers__shared "$u1, NULL, 50"
echo "wrote $(ls "$out"/*.args | wc -l) files for channel $ch, server $srv" >&2
