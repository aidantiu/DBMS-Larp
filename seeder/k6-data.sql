\set ON_ERROR_STOP on
-- Read-only export for the currently loaded dataset; run after bloat/validation.
-- Never reuse a different seed's IDs. K6_DATA points at the resulting JSON file.
WITH activity AS MATERIALIZED (
    SELECT c.server_id,c.id,count(m.id) AS messages
    FROM channels c LEFT JOIN messages m ON m.channel_id=c.id
    GROUP BY c.server_id,c.id
), selected AS (
    SELECT server_id,max(messages) AS hottest
    FROM activity
    WHERE server_id IN (SELECT server_id FROM server_members GROUP BY server_id HAVING count(*)>=10)
    GROUP BY server_id ORDER BY hottest DESC,server_id LIMIT 20
)
SELECT jsonb_build_object(
    '_comment','Exported from the connected dataset; up to 20 servers ordered by hottest channel, up to 100 members each. Keep with its DATASET.json; not automatically Host A IDs.',
    'servers',coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id',s.server_id::text,
        'channels',ARRAY(SELECT a.id::text FROM activity a WHERE a.server_id=s.server_id ORDER BY a.messages DESC,a.id),
        'hot_channel',(SELECT a.id::text FROM activity a WHERE a.server_id=s.server_id ORDER BY a.messages DESC,a.id LIMIT 1),
        'match_results_channel',(SELECT c.id::text FROM channels c WHERE c.server_id=s.server_id AND c.name='match-results' ORDER BY c.id LIMIT 1),
        'users',ARRAY(SELECT m.user_id::text FROM server_members m WHERE m.server_id=s.server_id ORDER BY m.user_id LIMIT 100)
    )) ORDER BY s.hottest DESC,s.server_id) FROM selected s),'[]'::jsonb),
    'search_terms',jsonb_build_array('baron','champion','draft','team')
);
