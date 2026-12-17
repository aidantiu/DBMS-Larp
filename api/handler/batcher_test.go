package handler_test

import (
	"context"
	"errors"
	"sync"
	"testing"

	"github.com/aidantiu/DBMS-Larp/api/handler"
)

func TestUsesMicroBatch(t *testing.T) {
	cases := []struct {
		step string
		want bool
	}{
		{"A0", false},
		{"A1", false},
		{"A1b", false},
		{"A2", false},
		{"A3", false},
		{"A4", false},
		{"A5", false},
		{"A6", false},
		{"A7", false},
		{"A8", false},
		{"A8b", false},
		{"A10", true}, // micro-batch starts at A10
		{"A11", true},
		{"A12", true},
		{"A13", true},
	}

	for _, c := range cases {
		if got := handler.UsesMicroBatch(c.step); got != c.want {
			t.Errorf("UsesMicroBatch(%q) = %v, want %v", c.step, got, c.want)
		}
	}
}

func TestEnqueueAfterStopFailsWithoutPanic(t *testing.T) {
	b := handler.NewBatcher(nil, nil)
	b.Start()
	b.Stop()
	b.Stop() // a second Stop is harmless

	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			err := b.Enqueue(context.Background(), &handler.MessageBatch{Done: make(chan handler.BatchResult, 1)})
			if !errors.Is(err, handler.ErrBatcherClosed) {
				t.Errorf("Enqueue after Stop: got %v, want ErrBatcherClosed", err)
			}
		}()
	}
	wg.Wait()
}

func TestStopRacingEnqueueNeverPanics(t *testing.T) {
	b := handler.NewBatcher(nil, nil) // no connection source: rows fail with an error, which is fine here
	b.Start()
	var wg sync.WaitGroup
	for range 50 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			done := make(chan handler.BatchResult, 1)
			if err := b.Enqueue(context.Background(), &handler.MessageBatch{Done: done}); err != nil {
				return // lost the race with Stop
			}
			if res := <-done; res.Err == nil { // every accepted row gets an answer
				t.Errorf("accepted row without a database committed")
			}
		}()
	}
	b.Stop()
	wg.Wait()
}
