// Package snowflake generates 64-bit time-ordered IDs:
// 41 bits of milliseconds since 2015-01-01 UTC, 10 bits of worker ID, 12 bits of sequence.
// The API and the seeder share it; the seeder packs historical timestamps with Pack.
package snowflake

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"sync"
	"time"
)

const (
	// Epoch is 2015-01-01T00:00:00Z in Unix milliseconds.
	Epoch = int64(1420070400000)

	workerBits   = 10
	sequenceBits = 12
	timeBits     = 41

	MaxWorkerID = 1<<workerBits - 1   // 1023
	maxSequence = 1<<sequenceBits - 1 // 4095
	maxElapsed  = 1<<timeBits - 1

	workerShift = sequenceBits
	timeShift   = sequenceBits + workerBits

	// maxBackstep is the largest clock regression absorbed by waiting.
	maxBackstep = 5 * time.Millisecond
)

// ErrClockMovedBack is returned when the clock moves back more than 5 ms.
var ErrClockMovedBack = errors.New("snowflake: clock moved back more than 5 ms")

// Node generates IDs for one worker. It is safe for concurrent use.
type Node struct {
	worker int64
	now    func() time.Time
	sleep  func(time.Duration)

	mu     sync.Mutex
	lastMs int64
	seq    int64
}

// New returns a Node for workerID, which must be in [0, 1023].
func New(workerID int) (*Node, error) {
	if workerID < 0 || workerID > MaxWorkerID {
		return nil, fmt.Errorf("snowflake: worker ID %d outside 0-%d", workerID, MaxWorkerID)
	}
	return &Node{worker: int64(workerID), now: time.Now, sleep: time.Sleep, lastMs: -1}, nil
}

// FromEnv returns a Node for the WORKER_ID environment variable; unset means worker 0.
func FromEnv() (*Node, error) {
	raw := os.Getenv("WORKER_ID")
	if raw == "" {
		return New(0)
	}
	id, err := strconv.Atoi(raw)
	if err != nil {
		return nil, fmt.Errorf("snowflake: WORKER_ID %q is not an integer", raw)
	}
	return New(id)
}

// Generate returns the next ID. A clock regression of up to 5 ms is absorbed by
// waiting; a larger one returns ErrClockMovedBack without issuing an ID.
func (n *Node) Generate() (int64, error) {
	n.mu.Lock()
	defer n.mu.Unlock()

	ms := n.now().UnixMilli()
	if ms < n.lastMs {
		back := time.Duration(n.lastMs-ms) * time.Millisecond
		if back > maxBackstep {
			return 0, ErrClockMovedBack
		}
		n.sleep(back)
		ms = n.waitPast(n.lastMs - 1)
	}

	if ms == n.lastMs {
		n.seq = (n.seq + 1) & maxSequence
		if n.seq == 0 {
			ms = n.waitPast(n.lastMs)
		}
	} else {
		n.seq = 0
	}
	n.lastMs = ms

	return Pack(ms, n.worker, n.seq)
}

// waitPast blocks until the clock reads a millisecond later than ms.
func (n *Node) waitPast(ms int64) int64 {
	for {
		now := n.now().UnixMilli()
		if now > ms {
			return now
		}
		n.sleep(time.Millisecond)
	}
}

// Pack builds an ID from a Unix-millisecond timestamp, worker ID and sequence.
// The seeder uses it with historical timestamps.
func Pack(unixMs, worker, seq int64) (int64, error) {
	elapsed := unixMs - Epoch
	switch {
	case elapsed < 0 || elapsed > maxElapsed:
		return 0, fmt.Errorf("snowflake: timestamp %d outside the 41-bit range from 2015-01-01", unixMs)
	case worker < 0 || worker > MaxWorkerID:
		return 0, fmt.Errorf("snowflake: worker ID %d outside 0-%d", worker, MaxWorkerID)
	case seq < 0 || seq > maxSequence:
		return 0, fmt.Errorf("snowflake: sequence %d outside 0-%d", seq, maxSequence)
	}
	return elapsed<<timeShift | worker<<workerShift | seq, nil
}

// Time returns the creation time encoded in id.
func Time(id int64) time.Time {
	return time.UnixMilli(id>>timeShift + Epoch).UTC()
}
