package snowflake

import (
	"errors"
	"regexp"
	"strconv"
	"sync"
	"testing"
	"time"
)

// fakeClock advances only when sleep is called.
type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time        { return c.t }
func (c *fakeClock) sleep(d time.Duration) { c.t = c.t.Add(d) }
func (c *fakeClock) set(ms int64)          { c.t = time.UnixMilli(ms) }
func newFake(t *testing.T, worker int) (*Node, *fakeClock) {
	t.Helper()
	n, err := New(worker)
	if err != nil {
		t.Fatal(err)
	}
	c := &fakeClock{t: time.UnixMilli(1_765_000_000_000)}
	n.now, n.sleep = c.now, c.sleep
	return n, c
}

func mustGen(t *testing.T, n *Node) int64 {
	t.Helper()
	id, err := n.Generate()
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func TestLayout(t *testing.T) {
	ms := int64(1_765_000_000_123)
	id, err := Pack(ms, 1023, 4095)
	if err != nil {
		t.Fatal(err)
	}
	if got := Time(id); got.UnixMilli() != ms {
		t.Errorf("Time = %d, want %d", got.UnixMilli(), ms)
	}
	if w := id >> workerShift & MaxWorkerID; w != 1023 {
		t.Errorf("worker = %d", w)
	}
	if s := id & maxSequence; s != 4095 {
		t.Errorf("seq = %d", s)
	}
	// The API exposes IDs as decimal strings matching the OpenAPI Id pattern.
	if !regexp.MustCompile(`^[1-9][0-9]{0,18}$`).MatchString(strconv.FormatInt(id, 10)) {
		t.Errorf("id %d does not match the Id pattern", id)
	}
}

func TestPackRejectsOutOfRange(t *testing.T) {
	for _, c := range []struct{ ms, w, s int64 }{
		{Epoch - 1, 0, 0},
		{Epoch + maxElapsed + 1, 0, 0},
		{Epoch, -1, 0},
		{Epoch, 1024, 0},
		{Epoch, 0, 4096},
		{Epoch, 0, -1},
	} {
		if _, err := Pack(c.ms, c.w, c.s); err == nil {
			t.Errorf("Pack(%d, %d, %d) accepted", c.ms, c.w, c.s)
		}
	}
}

func TestWorkerValidation(t *testing.T) {
	for _, w := range []int{-1, 1024} {
		if _, err := New(w); err == nil {
			t.Errorf("New(%d) accepted", w)
		}
	}
	for env, ok := range map[string]bool{"": true, "0": true, "1023": true, "1024": false, "abc": false, "-1": false} {
		t.Setenv("WORKER_ID", env)
		if _, err := FromEnv(); (err == nil) != ok {
			t.Errorf("WORKER_ID=%q: err=%v", env, err)
		}
	}
}

func TestSequenceOverflowWaitsForNextMillisecond(t *testing.T) {
	n, c := newFake(t, 7)
	start := c.t.UnixMilli()
	var prev int64
	for i := range maxSequence + 2 {
		id := mustGen(t, n)
		if id <= prev {
			t.Fatalf("id %d not increasing at %d", id, i)
		}
		prev = id
	}
	if got := Time(prev).UnixMilli(); got != start+1 {
		t.Errorf("4097th ID at ms %d, want %d", got, start+1)
	}
	if prev&maxSequence != 0 {
		t.Errorf("sequence after rollover = %d, want 0", prev&maxSequence)
	}
}

func TestSmallClockRegressionWaits(t *testing.T) {
	n, c := newFake(t, 1)
	first := mustGen(t, n)
	c.set(c.t.UnixMilli() - 5) // exactly 5 ms back: absorbed
	second := mustGen(t, n)
	if second <= first {
		t.Errorf("id after 5 ms regression %d <= %d", second, first)
	}
}

func TestLargeClockRegressionFails(t *testing.T) {
	n, c := newFake(t, 1)
	first := mustGen(t, n)
	c.set(c.t.UnixMilli() - 6)
	if _, err := n.Generate(); !errors.Is(err, ErrClockMovedBack) {
		t.Fatalf("err = %v, want ErrClockMovedBack", err)
	}
	// Recovers once the clock passes the last issued millisecond.
	c.set(Time(first).UnixMilli() + 1)
	if id := mustGen(t, n); id <= first {
		t.Errorf("id after recovery %d <= %d", id, first)
	}
}

func TestConcurrentUniqueAndOrderedPerWorker(t *testing.T) {
	const goroutines, per = 8, 2500 // 20,000 IDs, above the 10,000 IDs/s target
	var mu sync.Mutex
	seen := make(map[int64]struct{}, goroutines*per)
	var wg sync.WaitGroup
	nodes := []*Node{}
	for w := range 2 { // two API instances
		n, err := New(w)
		if err != nil {
			t.Fatal(err)
		}
		nodes = append(nodes, n)
	}
	for g := range goroutines {
		wg.Add(1)
		go func(n *Node) {
			defer wg.Done()
			prev := int64(0)
			local := make([]int64, 0, per)
			for range per {
				id, err := n.Generate()
				if err != nil {
					t.Error(err)
					return
				}
				if id <= prev {
					t.Errorf("id %d not increasing within goroutine", id)
				}
				prev = id
				local = append(local, id)
			}
			mu.Lock()
			for _, id := range local {
				seen[id] = struct{}{}
			}
			mu.Unlock()
		}(nodes[g%2])
	}
	wg.Wait()
	if len(seen) != goroutines*per {
		t.Errorf("%d unique IDs, want %d", len(seen), goroutines*per)
	}
}
