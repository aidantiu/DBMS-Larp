\set ON_ERROR_STOP on
-- Deterministic development data only. These IDs are the query .args contract.
BEGIN;
INSERT INTO servers VALUES (1789000000000000001, 'LCK fixture', true), (1789000000000000002, 'LEC fixture', true);
INSERT INTO users SELECT 1789000000000000100 + n, 'Player ' || n, true FROM generate_series(1, 200) n;
INSERT INTO server_members SELECT s.id, u.id, '2026-01-01T00:00:00Z'::timestamptz FROM servers s CROSS JOIN users u;
INSERT INTO channels VALUES
    (1789000000000000030,1789000000000000001,'general','Text'),
    (1789000000000000031,1789000000000000001,'match-results','Text'),
    (1789000000000000032,1789000000000000002,'general',NULL);
INSERT INTO player_ratings SELECT server_id, user_id, 1400 + (user_id % 21)::integer * 25, true FROM server_members;
INSERT INTO player_stats_raw (server_id,user_id,server_name,user_name,mmr,is_synthetic)
SELECT p.server_id,p.user_id,s.name,u.name,p.mmr,true FROM player_ratings p JOIN servers s ON s.id=p.server_id JOIN users u ON u.id=p.user_id;
INSERT INTO messages (channel_id,id,author_id,content,created_at)
SELECT CASE WHEN n <= 25100 THEN 1789000000000000030 ELSE 1789000000000000032 END,
    -- Shared Snowflake epoch (2015-01-01), message worker 1, sequence 0.
    -- Pack the historical created_at so live API writes sort after this seed.
    ((1767225600000::bigint + n - 1420070400000) << 22) | 4096, 1789000000000000101 + (n % 200),
    CASE WHEN n % 3 = 0 THEN 'baron champion team ' ELSE 'baroness draft ' END || n,
    '2026-01-01T00:00:00Z'::timestamptz + n * interval '1 millisecond'
FROM generate_series(1,25200) n;
INSERT INTO messages_raw (channel_id,id,server_id,author_id,channel_name,server_name,author_name,content,created_at)
SELECT m.channel_id,m.id,c.server_id,m.author_id,c.name,s.name,u.name,m.content,m.created_at
FROM messages m JOIN channels c ON c.id=m.channel_id JOIN servers s ON s.id=c.server_id JOIN users u ON u.id=m.author_id;
INSERT INTO matches VALUES (1789000000000000500,1789000000000000001,'fixture-match','2026-01-01T00:00:00Z',true,'synthetic',NULL);
INSERT INTO matches_raw VALUES (1789000000000000500,1789000000000000001,'LCK fixture','fixture-match','2026-01-01T00:00:00Z',true,'synthetic',NULL,'{"players":[]}');
INSERT INTO match_ingestions (idempotency_key,request,result) VALUES ('fixture-match','{}','{"id":"1789000000000000500"}');
COMMIT;
VACUUM (ANALYZE) messages;
VACUUM (ANALYZE) player_ratings;
ANALYZE messages_raw;
ANALYZE player_stats_raw;
