package rank

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReferenceTieBreak(t *testing.T) {
	// Two players tied on 1600: the higher user ID ranks first.
	got := Reference([]Rating{
		{UserID: 10, MMR: 1500},
		{UserID: 7, MMR: 1600},
		{UserID: 9, MMR: 1600},
		{UserID: 1789000000000000101, MMR: 1400}, // above 2^53, still exact
		{UserID: 1789000000000000100, MMR: 1400},
	})
	want := []int64{9, 7, 10, 1789000000000000101, 1789000000000000100}
	for i, id := range want {
		if got[i].UserID != id || got[i].Rank != int64(i+1) {
			t.Fatalf("position %d: got user %d rank %d, want user %d rank %d",
				i, got[i].UserID, got[i].Rank, id, i+1)
		}
	}
}

func TestKindFor(t *testing.T) {
	cases := map[string]Kind{
		"A0": NPlusOne, "A1": NPlusOne, "A1b": NPlusOne, "A2": NPlusOne, "A3": NPlusOne,
		"A4": Window, "A5": Window, "A6": Window, "A8b": Window, "A10": Window,
		"A11": Buckets, "A12": Redis, "A13": Redis,
	}
	for step, want := range cases {
		if got, err := KindFor(step); err != nil || got != want {
			t.Errorf("%s: got %q %v, want %q", step, got, err, want)
		}
	}
	if _, err := KindFor("A9"); err == nil {
		t.Error("A9 is skipped (ADR-0019) and must be rejected")
	}
	if _, err := New(nil, "A12"); !errors.Is(err, ErrModeUnavailable) {
		t.Errorf("A12 must not silently fall back, got %v", err)
	}
}

func TestRawSteps(t *testing.T) {
	for _, s := range []string{"A0", "A1", "A1b", "A2", "A3", "A4", "A5"} {
		if !Raw(s) {
			t.Errorf("%s should read *_raw tables", s)
		}
	}
	for _, s := range []string{"A6", "A7", "A8", "A8b", "A10", "A11"} {
		if Raw(s) {
			t.Errorf("%s should read normalized tables", s)
		}
	}
}

// TestQueriesMatchFiles keeps the Go copies equal to JC's db/queries files.
// It skips until those files are on this branch.
func TestQueriesMatchFiles(t *testing.T) {
	dir := filepath.Join("..", "..", "db", "queries")
	if _, err := os.Stat(filepath.Join(dir, "manifest.json")); err != nil {
		t.Skip("db/queries not present yet (JC's SQL foundation is unmerged)")
	}
	for name, sql := range queryFiles {
		b, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		if strings.TrimSpace(string(b)) != sql {
			t.Errorf("%s drifted from the Go copy in rank/queries.go", name)
		}
	}
}
