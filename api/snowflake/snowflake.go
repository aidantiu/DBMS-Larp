package snowflake

import (
	"errors"
	"sync"
	"time"
)

// Snowflake is a 64-bit ID composed of:
//   - 41 bits: milliseconds since 2015-01-01 UTC
//   - 10 bits: worker ID (0-1023)
//   - 12 bits: sequence number (0-4095)
const (
	workerBits       = 10
	sequenceBits     = 12

	workerMask       = 0x3FF     // 10 bits mask for worker ID
	sequenceMask     = 0xFFF     // 12 bits mask for sequence
	retryMax         = 10        // max retry attempts for sequence overflow

	twepoch          = 1735689600000 // 2015-01-01 UTC in milliseconds
	maxWorkerID      = int64(^(-1 << workerBits))

	shiftSequence = 0 // sequence occupies the lowest 12 bits
	shiftWorker   = 12 // worker ID occupies bits 12-21
	shiftTimestamp = 22 // timestamp occupies bits 22-62
)

// Snowflake generates unique 64-bit IDs similar to Twitter's Snowflake.
type Snowflake struct {
	mu        sync.Mutex
	lastTimestamp int64
	sequence    int64
	workerID    int64
}

// NewSnowflake creates a new Snowflake ID generator with the given worker ID.
// Worker ID must be between 0 and 1023 inclusive.
func NewSnowflake(workerID int64) (*Snowflake, error) {
	if workerID < 0 || workerID > maxWorkerID {
		return nil, errors.New("snowflake: worker ID must be between 0 and 1023")
	}
	return &Snowflake{
		workerID: workerID,
	}, nil
}

// Next generates the next unique Snowflake ID.
func (s *Snowflake) Next() (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.nextID()
}

func (s *Snowflake) nextID() (int64, error) {
	now := time.Now().UnixNano() / 1e6 // current time in milliseconds

	if now < s.lastTimestamp {
		return 0, errors.New("snowflake: clock moved backwards more than 5 ms")
	}

	if now == s.lastTimestamp {
		s.sequence++
		if s.sequence > sequenceMask {
			// Sequence overflow — wait for next millisecond
			for i := 0; i < retryMax; i++ {
				time.Sleep(1 * time.Millisecond)
				now = time.Now().UnixNano() / 1e6
				if now > s.lastTimestamp {
					s.lastTimestamp = now
					s.sequence = 0
					break
				}
			}
			if s.sequence > sequenceMask {
				return 0, errors.New("snowflake: clock advanced too slowly, could not get new millisecond")
			}
		}
	} else {
		// New millisecond — reset sequence
		s.lastTimestamp = now
		s.sequence = 0
	}

	ids := (now - twepoch) << shiftTimestamp
	ids |= (s.workerID << shiftWorker)
	ids |= s.sequence
	return ids, nil
}