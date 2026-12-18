package main

import (
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"time"
)

// Compose fresh real and synthetic communities in disjoint Snowflake worker
// namespaces. Source ratings are never changed by generated community matches.
func composeDataset(realDir, out string, randomSeed uint64, scale float64) error {
	if math.IsNaN(scale) || math.IsInf(scale, 0) || scale <= 0 {
		return errors.New("scale must be finite and positive")
	}
	real, err := verifyDataset(realDir)
	if err != nil {
		return err
	}
	if real.Kind != "real-import" {
		return errors.New("--real-dir must be a verified real-import dataset")
	}
	n := func(v int) int { return max(1, int(math.Round(float64(v)*scale))) }
	users, servers, matches, messages := n(100000)-real.RealUsers, n(1000)-real.RealServers, n(500000)-real.RealGames, n(4000000)-int(real.GeneratedMessages)
	if users < 10 || servers < 1 || matches < 1 || messages < 1 {
		return errors.New("target volumes too small for this real import plus synthetic communities; increase scale")
	}
	if err = freshDirectory(out); err != nil {
		return err
	}
	part := filepath.Join(out, ".synthetic")
	cfg := config{seed: randomSeed, out: part, users: users, servers: servers, matches: matches, messages: messages,
		largestServer: min(n(25000), users), vocab: 50000, minServer: 12, membershipSkew: 0.63, channelSkew: 1.1, vocabSkew: 1.07,
		start: time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC), end: time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)}
	if real.Audit != nil {
		start, e := time.Parse(time.RFC3339, real.Audit.DateStart)
		if e != nil {
			return e
		}
		end, e := time.Parse(time.RFC3339, real.Audit.DateEnd)
		if e != nil {
			return e
		}
		cfg.start, cfg.end = start, end.Add(time.Second)
	}
	if err = run(cfg); err != nil {
		return err
	}
	for _, name := range datasetTables {
		destination := filepath.Join(out, name+".csv")
		f, e := os.OpenFile(destination, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if e != nil {
			return e
		}
		for _, dir := range []string{realDir, part} {
			source, e := os.Open(filepath.Join(dir, name+".csv"))
			if e != nil {
				_ = f.Close()
				return e
			}
			_, e = io.Copy(f, source)
			_ = source.Close()
			if e != nil {
				_ = f.Close()
				return e
			}
		}
		if e = f.Close(); e != nil {
			return e
		}
	}
	tables, err := csvEvidence(out)
	if err != nil {
		return err
	}
	for name, want := range map[string]int64{"users": int64(n(100000)), "servers": int64(n(1000)), "matches": int64(n(500000)), "messages": int64(n(4000000))} {
		if tables[name].Rows != want {
			return fmt.Errorf("composed %s count %d != target %d", name, tables[name].Rows, want)
		}
	}
	e := datasetEvidence{Version: 1, Kind: "real-plus-synthetic", Tables: tables, Sources: real.Sources, RealGames: real.RealGames, SyntheticGames: int64(matches), RealUsers: real.RealUsers, RealServers: real.RealServers, GeneratedMessages: int64(n(4000000)), Audit: real.Audit}
	if err = saveJSON(filepath.Join(out, "DATASET.json"), e); err != nil {
		return err
	}
	return printJSON(e)
}
