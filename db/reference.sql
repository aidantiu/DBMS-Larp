-- Shared metadata and cross-mode retry ledger. Not part of the raw query workload.
CREATE TABLE IF NOT EXISTS users (
    id BIGINT PRIMARY KEY CHECK (id > 0),
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
    is_synthetic BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS servers (
    id BIGINT PRIMARY KEY CHECK (id > 0),
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
    is_synthetic BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS server_members (
    server_id BIGINT NOT NULL REFERENCES servers(id),
    user_id BIGINT NOT NULL REFERENCES users(id),
    joined_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (server_id, user_id)
);
CREATE TABLE IF NOT EXISTS channels (
    id BIGINT PRIMARY KEY CHECK (id > 0),
    server_id BIGINT NOT NULL REFERENCES servers(id),
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
    category TEXT CHECK (length(category) <= 64),
    UNIQUE (server_id, id)
);
CREATE TABLE IF NOT EXISTS match_ingestions (
    idempotency_key TEXT PRIMARY KEY CHECK (length(idempotency_key) > 0),
    request JSONB NOT NULL,
    result JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- The claiming transaction must populate result before committing.
CREATE OR REPLACE FUNCTION require_ingestion_result() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT FROM match_ingestions WHERE idempotency_key = NEW.idempotency_key AND result IS NULL) THEN
        RAISE EXCEPTION 'match ingestion must commit its original result' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = 'match_ingestions'::regclass AND tgname = 'ingestion_result_required') THEN
        CREATE CONSTRAINT TRIGGER ingestion_result_required AFTER INSERT OR UPDATE ON match_ingestions
            DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_ingestion_result();
    END IF;
END $$;
