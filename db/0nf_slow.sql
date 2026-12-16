\set ON_ERROR_STOP on
\ir reference.sql
BEGIN;
CREATE TABLE messages_raw (
    channel_id BIGINT NOT NULL, id BIGINT NOT NULL, server_id BIGINT NOT NULL,
    author_id BIGINT NOT NULL, channel_name TEXT NOT NULL, server_name TEXT NOT NULL,
    author_name TEXT NOT NULL, content TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL,
    raw JSONB NOT NULL DEFAULT '{}'
) WITH (autovacuum_enabled = false);
CREATE TABLE player_stats_raw (
    server_id BIGINT NOT NULL, user_id BIGINT NOT NULL, server_name TEXT NOT NULL,
    user_name TEXT NOT NULL, mmr INTEGER NOT NULL,
    is_synthetic BOOLEAN NOT NULL DEFAULT false, raw JSONB NOT NULL DEFAULT '{}'
) WITH (autovacuum_enabled = false);
CREATE TABLE matches_raw (
    id BIGINT NOT NULL, server_id BIGINT NOT NULL, server_name TEXT NOT NULL,
    idempotency_key TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL,
    is_synthetic BOOLEAN NOT NULL DEFAULT false,
    source TEXT NOT NULL CHECK (source IN ('oracles_elixir', 'synthetic')),
    source_game_id TEXT, raw JSONB NOT NULL
) WITH (autovacuum_enabled = false);
COMMIT;
