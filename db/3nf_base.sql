\set ON_ERROR_STOP on
\ir reference.sql
BEGIN;
-- Seed this shape before ablation. A6 activates its workload indexes.
CREATE TABLE messages (
    channel_id BIGINT NOT NULL REFERENCES channels(id),
    id BIGINT NOT NULL CHECK (id > 0),
    author_id BIGINT NOT NULL REFERENCES users(id),
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE matches (
    id BIGINT PRIMARY KEY CHECK (id > 0),
    server_id BIGINT NOT NULL REFERENCES servers(id),
    idempotency_key TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL,
    is_synthetic BOOLEAN NOT NULL DEFAULT false,
    source TEXT NOT NULL CHECK (source IN ('oracles_elixir', 'synthetic')),
    source_game_id TEXT UNIQUE
);
CREATE TABLE match_players (
    match_id BIGINT NOT NULL REFERENCES matches(id),
    user_id BIGINT NOT NULL REFERENCES users(id),
    team SMALLINT NOT NULL CHECK (team IN (1, 2)),
    mmr_before INTEGER NOT NULL, mmr_after INTEGER NOT NULL,
    PRIMARY KEY (match_id, user_id)
);
CREATE TABLE player_ratings (
    server_id BIGINT NOT NULL, user_id BIGINT NOT NULL, mmr INTEGER NOT NULL,
    is_synthetic BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (server_id, user_id),
    FOREIGN KEY (server_id, user_id) REFERENCES server_members(server_id, user_id)
);
-- Callers run rating_server_lock at every step, whatever the request mode. Until A11 it is a
-- no-op; A11 replaces it with the per-server lock its bucket guard requires (A11.down restores this).
CREATE FUNCTION lock_rating_server(s BIGINT) RETURNS void LANGUAGE sql AS $$ SELECT $$;
COMMIT;
