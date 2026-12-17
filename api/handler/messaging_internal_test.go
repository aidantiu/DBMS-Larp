package handler

import (
	"reflect"
	"testing"
)

func TestHistoryQueryFollowsStepAndPage(t *testing.T) {
	const ch, before = int64(30), int64(900)
	cases := []struct {
		name, step string
		before     int64
		page       int
		wantName   string
		wantArgs   []any
	}{
		{"A0 page 1 is the latest page", "A0", 0, 1, "channel_page", []any{ch, 50}},
		{"A0 page 2 is OFFSET", "A0", 0, 2, "channel_history_offset", []any{ch, 2, 50}},
		{"A2 page 9 is OFFSET", "A2", 0, 9, "channel_history_offset", []any{ch, 9, 50}},
		{"A3 latest page", "A3", 0, 1, "channel_page", []any{ch, 50}},
		{"A3 history uses the cursor", "A3", before, 1, "channel_history", []any{ch, before, 50}},
		{"A10 history uses the cursor", "A10", before, 1, "channel_history", []any{ch, before, 50}},
	}
	for _, c := range cases {
		name, args := historyQuery(c.step, ch, c.before, c.page, 50)
		if name != c.wantName || !reflect.DeepEqual(args, c.wantArgs) {
			t.Errorf("%s: got %s %v, want %s %v", c.name, name, args, c.wantName, c.wantArgs)
		}
	}
}

func TestMode3RunsMode2SQL(t *testing.T) {
	for _, step := range []string{"A12", "A13"} {
		if got := sqlStep(step); got != "A11" {
			t.Errorf("sqlStep(%s) = %s, want A11", step, got)
		}
	}
	if got := sqlStep("A10"); got != "A10" {
		t.Errorf("sqlStep(A10) = %s", got)
	}
}
