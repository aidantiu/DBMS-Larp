#!/usr/bin/env bash
# Writes the k6 K6_DATA file (shape of loadtest/k6/data/fixture.json) from the loaded seed:
# the 20 most active servers hottest first, each with its channels hottest first, its
# #match-results channel and its 64 most active members. Run after load.sh on Host A.
# Usage: seeder/k6data.sh > loadtest/k6/data/full-seed.json
set -euo pipefail

pg=${PG_CONTAINER:-dbms-sut-postgres-1}
comment=${K6DATA_COMMENT:-"Full seed: 20 most active servers, hottest first; users are the 64 most active members per server."}

docker exec -i "$pg" psql -X -At -v ON_ERROR_STOP=1 -v comment="$comment" \
  -U "${POSTGRES_USER:-dbms}" -d "${POSTGRES_DB:-dbms}" <<'SQL'
WITH chan AS (
  SELECT c.server_id, c.id, c.name, count(m.id) AS n
  FROM channels c LEFT JOIN messages m ON m.channel_id = c.id
  GROUP BY c.server_id, c.id, c.name
), srv AS (
  SELECT server_id, sum(n) AS n FROM chan GROUP BY server_id
  ORDER BY sum(n) DESC, server_id LIMIT 20
), ranked AS (
  SELECT s.server_id, s.n,
    (SELECT json_agg(c.id::text ORDER BY c.n DESC, c.id) FROM chan c WHERE c.server_id = s.server_id) AS channels,
    (SELECT c.id::text FROM chan c WHERE c.server_id = s.server_id ORDER BY c.n DESC, c.id LIMIT 1) AS hot,
    (SELECT c.id::text FROM chan c WHERE c.server_id = s.server_id AND c.name = 'match-results' ORDER BY c.id LIMIT 1) AS results,
    (SELECT json_agg(u.user_id::text ORDER BY u.n DESC, u.user_id) FROM (
       SELECT sm.user_id, count(m.id) AS n
       FROM server_members sm
       LEFT JOIN messages m ON m.author_id = sm.user_id
         AND m.channel_id IN (SELECT id FROM channels WHERE server_id = s.server_id)
       WHERE sm.server_id = s.server_id
       GROUP BY sm.user_id ORDER BY count(m.id) DESC, sm.user_id LIMIT 64) u) AS users
  FROM srv s
)
SELECT jsonb_pretty(jsonb_build_object(
  '_comment', :'comment',
  'search_terms', jsonb_build_array('baron', 'jinx', 'draft', 'thresh', 'gank'),
  'servers', (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', server_id::text, 'channels', channels, 'hot_channel', hot,
      'match_results_channel', results, 'users', users)) ORDER BY n DESC, server_id) FROM ranked)));
SQL
