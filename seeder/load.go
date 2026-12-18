package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/jackc/pgx/v5"
)

var copyColumns = map[string]string{
	"users": "id,name,is_synthetic", "servers": "id,name,is_synthetic",
	"server_members": "server_id,user_id,joined_at", "channels": "id,server_id,name,category",
	"messages":         "channel_id,id,author_id,content,created_at",
	"matches":          "id,server_id,idempotency_key,created_at,is_synthetic,source,source_game_id",
	"match_players":    "match_id,user_id,team,mmr_before,mmr_after",
	"player_ratings":   "server_id,user_id,mmr,is_synthetic",
	"messages_raw":     "channel_id,id,server_id,author_id,channel_name,server_name,author_name,content,created_at",
	"player_stats_raw": "server_id,user_id,server_name,user_name,mmr,is_synthetic",
	"matches_raw":      "id,server_id,server_name,idempotency_key,created_at,is_synthetic,source,source_game_id,raw",
}

func databaseConnection(ctx context.Context) (*pgx.Conn, error) {
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		return nil, errors.New("DATABASE_URL is required")
	}
	conn, err := pgx.Connect(ctx, dsn)
	if err != nil {
		return nil, errors.New("database connection failed (check DATABASE_URL; credentials omitted)")
	}
	return conn, nil
}
func loadDataset(dir string) error {
	evidence, err := verifyDataset(dir)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Hour)
	defer cancel()
	conn, err := databaseConnection(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close(context.Background()) }()
	tx, err := conn.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	if _, err = tx.Exec(ctx, "SET LOCAL lock_timeout='5s'"); err != nil {
		return err
	}
	// Fixed identifiers only. Hold locks until both representations and ledger commit.
	for _, name := range append(append([]string{}, datasetTables...), "match_ingestions", "ablation_state") {
		if _, err = tx.Exec(ctx, "LOCK TABLE "+pgx.Identifier{name}.Sanitize()+" IN ACCESS EXCLUSIVE MODE"); err != nil {
			return err
		}
		if name == "ablation_state" {
			continue
		}
		var populated bool
		if err = tx.QueryRow(ctx, "SELECT EXISTS (SELECT FROM "+pgx.Identifier{name}.Sanitize()+" LIMIT 1)").Scan(&populated); err != nil {
			return err
		}
		if populated {
			return fmt.Errorf("load refused: %s is populated; use a fresh database", name)
		}
	}
	var step string
	var dirty bool
	if err = tx.QueryRow(ctx, "SELECT step,dirty FROM ablation_state WHERE id").Scan(&step, &dirty); err != nil {
		return err
	}
	if step != "A0" || dirty {
		return errors.New("load requires a clean A0 database")
	}
	for _, name := range datasetTables {
		f, e := os.Open(filepath.Join(dir, name+".csv"))
		if e != nil {
			return e
		}
		tag, e := conn.PgConn().CopyFrom(ctx, f, "COPY "+name+"("+copyColumns[name]+") FROM STDIN WITH (FORMAT csv)")
		_ = f.Close()
		if e != nil {
			return fmt.Errorf("COPY %s: %w", name, e)
		}
		if tag.RowsAffected() != evidence.Tables[name].Rows {
			return fmt.Errorf("COPY %s count mismatch", name)
		}
	}
	if _, err = tx.Exec(ctx, `INSERT INTO match_ingestions(idempotency_key,request,result,created_at) SELECT idempotency_key,'{}',jsonb_build_object('id',id::text),created_at FROM matches`); err != nil {
		return err
	}
	// Paired data must agree before any imported rows become visible.
	if _, err = tx.Exec(ctx, `DO $$ BEGIN
 IF EXISTS ((SELECT server_id,user_id,mmr,is_synthetic FROM player_ratings EXCEPT SELECT server_id,user_id,mmr,is_synthetic FROM player_stats_raw)
 UNION ALL (SELECT server_id,user_id,mmr,is_synthetic FROM player_stats_raw EXCEPT SELECT server_id,user_id,mmr,is_synthetic FROM player_ratings)) THEN RAISE EXCEPTION 'rating representations differ'; END IF;
 IF EXISTS ((SELECT id,server_id,idempotency_key,created_at,is_synthetic,source,source_game_id FROM matches EXCEPT SELECT id,server_id,idempotency_key,created_at,is_synthetic,source,source_game_id FROM matches_raw)
 UNION ALL (SELECT id,server_id,idempotency_key,created_at,is_synthetic,source,source_game_id FROM matches_raw EXCEPT SELECT id,server_id,idempotency_key,created_at,is_synthetic,source,source_game_id FROM matches)) THEN RAISE EXCEPTION 'match representations differ'; END IF;
 IF EXISTS ((SELECT channel_id,id,author_id,content,created_at FROM messages EXCEPT SELECT channel_id,id,author_id,content,created_at FROM messages_raw)
 UNION ALL (SELECT channel_id,id,author_id,content,created_at FROM messages_raw EXCEPT SELECT channel_id,id,author_id,content,created_at FROM messages)) THEN RAISE EXCEPTION 'message representations differ'; END IF;
 END $$`); err != nil {
		return err
	}
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	return printJSON(map[string]any{"loaded": evidence.Tables, "kind": evidence.Kind, "target": "both", "bloat_applied": false})
}
