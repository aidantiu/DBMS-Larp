\set ON_ERROR_STOP on
DO $$ BEGIN
    IF EXISTS (SELECT channel_id,id FROM messages_raw GROUP BY channel_id,id HAVING count(*) <> 1)
       OR EXISTS (SELECT server_id,user_id FROM player_stats_raw GROUP BY server_id,user_id HAVING count(*) <> 1) THEN
        RAISE EXCEPTION 'raw seed contains duplicate logical identities';
    END IF;
    IF EXISTS (
        (SELECT channel_id,id,author_id,content,created_at FROM messages_raw EXCEPT SELECT channel_id,id,author_id,content,created_at FROM messages)
        UNION ALL
        (SELECT channel_id,id,author_id,content,created_at FROM messages EXCEPT SELECT channel_id,id,author_id,content,created_at FROM messages_raw)
    ) THEN RAISE EXCEPTION 'raw and normalized message sets differ'; END IF;
    IF EXISTS (
        (SELECT server_id,user_id,mmr FROM player_stats_raw EXCEPT SELECT server_id,user_id,mmr FROM player_ratings)
        UNION ALL
        (SELECT server_id,user_id,mmr FROM player_ratings EXCEPT SELECT server_id,user_id,mmr FROM player_stats_raw)
    ) THEN RAISE EXCEPTION 'raw and normalized ratings differ'; END IF;
    IF EXISTS (SELECT FROM messages_raw r LEFT JOIN channels c ON c.id=r.channel_id
        LEFT JOIN server_members sm ON sm.server_id=c.server_id AND sm.user_id=r.author_id
        WHERE c.id IS NULL OR sm.user_id IS NULL OR r.server_id<>c.server_id) THEN
        RAISE EXCEPTION 'raw message membership or server identity is invalid';
    END IF;
END $$;
SELECT relname, n_live_tup, n_dead_tup, pg_relation_size(relid) AS heap_bytes,
    pg_indexes_size(relid) AS index_bytes, pg_total_relation_size(relid) AS total_bytes
FROM pg_stat_user_tables ORDER BY relname;
