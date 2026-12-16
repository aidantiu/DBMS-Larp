DO $$ BEGIN
    RAISE EXCEPTION 'A1b reversal requires the harness whole-cluster baseline snapshot restore; VACUUM FULL has no SQL inverse';
END $$;
