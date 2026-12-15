BEGIN;
LOCK TABLE player_ratings IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE rating_buckets (
    server_id BIGINT NOT NULL REFERENCES servers(id), bucket INTEGER NOT NULL,
    players BIGINT NOT NULL CHECK (players >= 0), PRIMARY KEY (server_id, bucket)
);
INSERT INTO rating_buckets SELECT server_id, mmr / 25, count(*) FROM player_ratings GROUP BY server_id, mmr / 25;
CREATE FUNCTION lock_rating_server(s BIGINT) RETURNS void LANGUAGE sql AS $$ SELECT pg_advisory_xact_lock(s) $$;
CREATE FUNCTION guard_rating_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s BIGINT;
BEGIN
    IF TG_OP = 'UPDATE' AND (OLD.server_id, OLD.user_id) IS DISTINCT FROM (NEW.server_id, NEW.user_id) THEN
        RAISE EXCEPTION 'rating identity is immutable; delete and insert under the server lock';
    END IF;
    s := CASE WHEN TG_OP = 'DELETE' THEN OLD.server_id ELSE NEW.server_id END;
    IF NOT EXISTS (SELECT FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid() AND granted
        AND mode = 'ExclusiveLock' AND objsubid = 1
        AND classid::bigint = (s >> 32) AND objid::bigint = (s & 4294967295)) THEN
        RAISE EXCEPTION 'call lock_rating_server(%) before locking or changing ratings', s USING ERRCODE = '55000';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
CREATE FUNCTION maintain_rating_buckets() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.mmr / 25 = NEW.mmr / 25 THEN RETURN NEW; END IF;
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        UPDATE rating_buckets SET players = players - 1 WHERE server_id = OLD.server_id AND bucket = OLD.mmr / 25;
        IF NOT FOUND THEN RAISE EXCEPTION 'missing old rating bucket'; END IF;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        INSERT INTO rating_buckets VALUES (NEW.server_id, NEW.mmr / 25, 1)
        ON CONFLICT (server_id, bucket) DO UPDATE SET players = rating_buckets.players + 1;
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER ratings_write_guard BEFORE INSERT OR UPDATE OR DELETE ON player_ratings FOR EACH ROW EXECUTE FUNCTION guard_rating_write();
CREATE TRIGGER ratings_bucket_counts AFTER INSERT OR UPDATE OR DELETE ON player_ratings FOR EACH ROW EXECUTE FUNCTION maintain_rating_buckets();
COMMIT;
