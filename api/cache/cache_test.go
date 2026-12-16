package cache

import (
	"context"
	"testing"
)

func TestPageKey(t *testing.T) {
	key := PageKey("A13", "12345", "67890", 50)
	want := "msg:A13:12345:67890:50"
	if key != want {
		t.Errorf("PageKey = %q, want %q", key, want)
	}
}

func TestChannelPattern(t *testing.T) {
	pattern := ChannelPattern("12345")
	want := "msg:*:12345:*"
	if pattern != want {
		t.Errorf("ChannelPattern = %q, want %q", pattern, want)
	}
}

func TestUsesCache(t *testing.T) {
	cases := []struct {
		step string
		want bool
	}{
		{"A0", false},
		{"A1", false},
		{"A10", false},
		{"A11", false},
		{"A12", true}, // Mode 3 starts at A12
		{"A13", true},
	}

	for _, c := range cases {
		if got := UsesCache(c.step); got != c.want {
			t.Errorf("UsesCache(%q) = %v, want %v", c.step, got, c.want)
		}
	}
}

func TestNilCacheIsNoOp(t *testing.T) {
	var c *Cache

	// All methods should be safe to call on nil
	if err := c.Close(); err != nil {
		t.Errorf("Close on nil: %v", err)
	}

	result, fromCache, err := c.GetOrFetch(context.TODO(), "key", func() (any, error) {
		return "data", nil
	})
	if err != nil {
		t.Errorf("GetOrFetch on nil: %v", err)
	}
	if fromCache {
		t.Error("fromCache should be false on nil cache")
	}
	if result != "data" {
		t.Errorf("result = %v, want 'data'", result)
	}
}
