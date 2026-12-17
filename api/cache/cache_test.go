package cache

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
)

func newTestCache(t *testing.T) (*Cache, *miniredis.Miniredis) {
	t.Helper()
	mr := miniredis.RunT(t)
	c := New(mr.Addr())
	t.Cleanup(func() { _ = c.Close() })
	return c, mr
}

func TestPageKey(t *testing.T) {
	key := PageKey("A13", "12345", 7, "67890", 50)
	want := "msg:page:A13:12345:7:67890:50"
	if key != want {
		t.Errorf("PageKey = %q, want %q", key, want)
	}
}

func TestUsesCacheStartsAtA13(t *testing.T) {
	for step, want := range map[string]bool{
		"A0": false, "A10": false, "A11": false,
		"A12": false, // Redis ranks only
		"A13": true,
	} {
		if got := UsesCache(step); got != want {
			t.Errorf("UsesCache(%q) = %v, want %v", step, got, want)
		}
	}
}

func TestNilCacheIsNoOp(t *testing.T) {
	var c *Cache
	if err := c.Close(); err != nil {
		t.Errorf("Close on nil: %v", err)
	}
	if err := c.InvalidateChannel(context.Background(), "1"); err != nil {
		t.Errorf("InvalidateChannel on nil: %v", err)
	}
	page, fromCache, err := c.Page(context.Background(), "A13", "1", "", 50, func(context.Context) ([]byte, error) {
		return []byte("data"), nil
	})
	if err != nil || fromCache || string(page) != "data" {
		t.Errorf("Page on nil = %q, %v, %v", page, fromCache, err)
	}
}

func counting(body string, calls *atomic.Int32) func(context.Context) ([]byte, error) {
	return func(context.Context) ([]byte, error) {
		calls.Add(1)
		return []byte(body), nil
	}
}

func TestLatestPageIsCachedUntilTTLOrWrite(t *testing.T) {
	c, mr := newTestCache(t)
	ctx := context.Background()
	var calls atomic.Int32

	get := func(body string) (string, bool) {
		t.Helper()
		page, hit, err := c.Page(ctx, "A13", "10", "", 50, counting(body, &calls))
		if err != nil {
			t.Fatal(err)
		}
		return string(page), hit
	}

	if page, hit := get("v1"); page != "v1" || hit {
		t.Fatalf("first read = %q hit=%v", page, hit)
	}
	if page, hit := get("v2"); page != "v1" || !hit {
		t.Fatalf("second read = %q hit=%v, want the cached v1", page, hit)
	}
	if err := c.InvalidateChannel(ctx, "10"); err != nil {
		t.Fatal(err)
	}
	if page, hit := get("v2"); page != "v2" || hit {
		t.Fatalf("read after write = %q hit=%v, want a fresh v2", page, hit)
	}
	mr.FastForward(DefaultTTL + 50*time.Millisecond)
	if page, hit := get("v3"); page != "v3" || hit {
		t.Fatalf("read after TTL = %q hit=%v, want a fresh v3", page, hit)
	}
	if got := calls.Load(); got != 3 {
		t.Errorf("fetches = %d, want 3", got)
	}
}

func TestInvalidationIsPerChannel(t *testing.T) {
	c, _ := newTestCache(t)
	ctx := context.Background()
	var calls atomic.Int32
	for _, ch := range []string{"1", "2"} {
		if _, _, err := c.Page(ctx, "A13", ch, "", 50, counting("x", &calls)); err != nil {
			t.Fatal(err)
		}
	}
	if err := c.InvalidateChannel(ctx, "1"); err != nil {
		t.Fatal(err)
	}
	if _, hit, _ := c.Page(ctx, "A13", "2", "", 50, counting("x", &calls)); !hit {
		t.Error("writing to channel 1 evicted channel 2")
	}
	if _, hit, _ := c.Page(ctx, "A13", "1", "", 50, counting("x", &calls)); hit {
		t.Error("channel 1 still served from cache after a write")
	}
}

func TestHistoryPagesAreNotCached(t *testing.T) {
	c, _ := newTestCache(t)
	var calls atomic.Int32
	for range 2 {
		if _, hit, err := c.Page(context.Background(), "A13", "10", "999", 50, counting("old", &calls)); err != nil || hit {
			t.Fatalf("history read: hit=%v err=%v", hit, err)
		}
	}
	if got := calls.Load(); got != 2 {
		t.Errorf("fetches = %d, want 2 (history is never cached)", got)
	}
}

// A read that started before a write must not leave its old page where reads
// after the write look.
func TestSlowReadCannotPoisonAfterWrite(t *testing.T) {
	c, _ := newTestCache(t)
	ctx := context.Background()
	started, release := make(chan struct{}), make(chan struct{})

	slow := make(chan string, 1)
	go func() {
		page, _, err := c.Page(ctx, "A13", "10", "", 50, func(context.Context) ([]byte, error) {
			close(started)
			<-release // the database read happened before the write committed
			return []byte("old"), nil
		})
		if err != nil {
			t.Error(err)
		}
		slow <- string(page)
	}()
	<-started
	if err := c.InvalidateChannel(ctx, "10"); err != nil { // the write commits and invalidates
		t.Fatal(err)
	}
	close(release)
	if got := <-slow; got != "old" {
		t.Fatalf("slow reader got %q", got)
	}

	var calls atomic.Int32
	page, hit, err := c.Page(ctx, "A13", "10", "", 50, counting("new", &calls))
	if err != nil || hit || string(page) != "new" {
		t.Fatalf("read after the write = %q hit=%v err=%v, want a fresh new", page, hit, err)
	}
}

// Identical in-flight reads share one fetch, and the first caller giving up
// does not fail the callers merged behind it.
func TestSingleflightSurvivesFirstCallerCancel(t *testing.T) {
	c, _ := newTestCache(t)
	started, release := make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	fetch := func(ctx context.Context) ([]byte, error) {
		calls.Add(1)
		close(started)
		select {
		case <-release:
			return []byte("page"), nil
		case <-ctx.Done():
			return nil, ctx.Err() // would be the first caller's cancellation if the fetch inherited it
		}
	}

	leaderCtx, cancelLeader := context.WithCancel(context.Background())
	leaderErr := make(chan error, 1)
	go func() {
		_, _, err := c.Page(leaderCtx, "A13", "10", "", 50, fetch)
		leaderErr <- err
	}()
	<-started

	var wg sync.WaitGroup
	followerPage := make(chan string, 1)
	wg.Add(1)
	go func() {
		defer wg.Done()
		page, _, err := c.Page(context.Background(), "A13", "10", "", 50, func(context.Context) ([]byte, error) {
			calls.Add(1)
			return []byte("duplicate"), nil
		})
		if err != nil {
			t.Error(err)
		}
		followerPage <- string(page)
	}()
	time.Sleep(50 * time.Millisecond) // let the follower join the flight
	cancelLeader()
	if err := <-leaderErr; err == nil {
		t.Error("cancelled leader should return its own context error")
	}
	close(release)
	wg.Wait()
	if got := <-followerPage; got != "page" {
		t.Errorf("follower got %q, want the shared page", got)
	}
	if got := calls.Load(); got != 1 {
		t.Errorf("fetches = %d, want 1", got)
	}
}
