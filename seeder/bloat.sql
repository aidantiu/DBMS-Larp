\set ON_ERROR_STOP on
-- seeder bloat (ADR-0022): physical bloat in the raw tables only, with the same
-- logical edits mirrored into the normalized tables so validate-seed.sql passes.
-- Raw autovacuum stays off; raw tables get ANALYZE only.

-- About 35% of messages edited and 10% deleted. hashint8 makes the choice
-- deterministic for a given seed. Target: at least 30% dead tuples in messages_raw.
UPDATE messages_raw SET content = content || ' (edited)' WHERE abs(hashint8(id)) % 100 BETWEEN 10 AND 44;
UPDATE messages SET content = content || ' (edited)' WHERE abs(hashint8(id)) % 100 BETWEEN 10 AND 44;
DELETE FROM messages_raw WHERE abs(hashint8(id)) % 100 < 10;
DELETE FROM messages WHERE abs(hashint8(id)) % 100 < 10;

-- MMR replay on the raw ratings: reset to the start rating, pass through the
-- midpoint, then land on the replayed rating already in player_ratings.
UPDATE player_stats_raw SET mmr = 1500;
UPDATE player_stats_raw r SET mmr = 1500 + (p.mmr - 1500) / 2
FROM player_ratings p WHERE p.server_id = r.server_id AND p.user_id = r.user_id;
UPDATE player_stats_raw r SET mmr = p.mmr
FROM player_ratings p WHERE p.server_id = r.server_id AND p.user_id = r.user_id;

VACUUM (ANALYZE) users, servers, server_members, channels, messages, matches, match_players, player_ratings;
ANALYZE messages_raw;
ANALYZE player_stats_raw;
ANALYZE matches_raw;
