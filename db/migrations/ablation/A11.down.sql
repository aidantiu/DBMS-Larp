BEGIN;
DROP TRIGGER ratings_bucket_counts ON player_ratings;
DROP TRIGGER ratings_write_guard ON player_ratings;
DROP FUNCTION maintain_rating_buckets();
DROP FUNCTION guard_rating_write();
CREATE OR REPLACE FUNCTION lock_rating_server(s BIGINT) RETURNS void LANGUAGE sql AS $$ SELECT $$;
DROP TABLE rating_buckets;
COMMIT;
