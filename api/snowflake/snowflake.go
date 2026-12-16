package snowflake

import (
	"errors"
	"fmt"
	"os"
	"sync"
	"time"
)

// snowflake ID: 64 bits
// 41 bits: milliseconds since 2015-01-01 UTC
// 10 bits: worker ID
// 12 bits: sequence

const (
	workerBits      = 10
	sequenceBits    = 12
	workerShift     = sequenceBits
	sequenceMask    = -1 ^ (1 << sequenceBits) // 0xFFF
	timeShift       = sequenceBits + workerBits
	twepoch         = 1420070400000 // 2015-01-01 UTC in milliseconds
	maxWorkerId     = -1 ^ (-1 << workerBits)  // 1023
	maxSequence     = sequenceMask             // 4095
)

// ErrClockMovedBack is returned when the clock moves back more than 5 ms.
var ErrClockMovedBack = errors.New("clock moved back more than 5 ms")

// Config holds configuration for a Snowflake node.
type Config struct {
	// WorkerId is the unique worker ID (0-1023). Defaults to 1 if not set.
	WorkerId int
}

// Node is a Snowflake ID generator.
type Node struct {
	mu        sync.Mutex
	lastTimestamp int64
	sequence    int64
	workerId    int64
}

// New creates a new Snowflake node with the given worker ID.
func New(workerId int) *Node {
	if workerId > maxWorkerId || workerId < 0 {
		workerId = 1 // default
	}
	return &Node{
		workerId: int64(workerId),
		lastTimestamp: -1,
	}
}

// NewWithConfig creates a new Snowflake node with the given configuration.
func NewWithConfig(cfg Config) *Node {
	return New(cfg.WorkerId)
}

// Generate generates a new Snowflake ID.
func (n *Node) Generate() (int64, error) {
	n.mu.Lock()
	defer n.mu.Unlock()

	now := time.Now().UnixNano() / 1e6 // current time in milliseconds

	if now < n.lastTimestamp {
		delta := n.lastTimestamp - now
		if delta < 5 {
			// Wait for the next millisecond
			time.Sleep(time.Duration(-delta) * time.Millisecond)
		} else {
			n.mu.Unlock()
			return 0, ErrClockMovedBack
		}
	}

	if now == n.lastTimestamp {
		n.sequence = (n.sequence + 1) & sequenceMask
		if n.sequence == 0 {
			// Sequence exhausted; wait for next millisecond
			for now <= n.lastTimestamp {
				time.Sleep(1 * time.Millisecond)
				now = time.Now().UnixNano() / 1e6
			}
			n.sequence = 0
			n.lastTimestamp = now
		}
	} else {
		n.sequence = 0
		n.lastTimestamp = now
	}

	id := int64((now-twepoch)<<timeShift | (n.workerId << workerShift) | n.sequence)
	return id, nil
}

// SeededGenerate generates a Snowflake ID from a historical timestamp and worker ID.
// This is useful for the seeder that uses the same package with historical timestamps.
func SeededGenerate(timestampMs int64, workerId int, sequence int64) (int64, error) {
	if timestampMs < twepoch {
		return 0, errors.New("timestamp before twepoch")
	}
	if workerId > maxWorkerId || workerId < 0 {
		workerId = 1
	}
	sequence = sequence & sequenceMask
	id := int64((timestampMs-twepoch)<<(sequenceBits+workerShift) | (int64(workerId) << workerShift) | sequence)
	return id, nil
}

// WorkerId returns the worker ID of the node.
func (n *Node) WorkerId() int64 {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.workerId
}

// Sequence returns the last sequence number used.
func (n *Node) Sequence() int64 {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.sequence
}

// WorkerIdFromEnv creates a Snowflake node with worker ID from environment variable.
// The WORKER_ID environment variable should be set to a value between 0 and 1023.
func WorkerIdFromEnv() *Node {
	env := "1" // default
	if v := os.Getenv("WORKER_ID"); v != "" {
		env = v
	}
	var workerId int
	_, err := fmt.Sscanf(env, "%d", &workerId)
	if err != nil {
		workerId = 1
	}
	return New(workerId)
}

// MustGenerate generates a Snowflake ID, panicking on error.
func (n *Node) MustGenerate() int64 {
	id, err := n.Generate()
	if err != nil {
		panic(err)
	}
	return id
}

// GenerateMany generates n Snowflake IDs.
func (n *Node) GenerateMany(n int) []int64 {
	ids := make([]int64, n)
	for i := 0; i < n; i++ {
		ids[i] = n.MustGenerate()
	}
	return ids
}