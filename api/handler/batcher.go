// Package handler provides HTTP handlers for the messaging API.
package handler

import (
	"context"
	"log"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	// batchSize is the max rows before a forced flush.
	batchSize = 500
	// flushInterval is the max time since first row before a forced flush.
	flushInterval = 15 * time.Millisecond
)

// MessageBatch is a pending message insert with a channel to signal completion.
type MessageBatch struct {
	ChannelID int64
	ID        int64
	AuthorID  int64
	Content   string
	CreatedAt time.Time
	Done      chan error // closed after commit/rollback with nil or error
}

// Batcher buffers message inserts and flushes them in batches using COPY.
// Used in A10+ for high-throughput message writes.
type Batcher struct {
	db      *DB
	step    string
	pending chan *MessageBatch
	wg      sync.WaitGroup
	stopCh  chan struct{}
}

// NewBatcher creates a batcher that flushes to db using the given step's insert query.
// Call Start() to begin processing.
func NewBatcher(db *DB, step string) *Batcher {
	return &Batcher{
		db:      db,
		step:    step,
		pending: make(chan *MessageBatch, batchSize*2),
		stopCh:  make(chan struct{}),
	}
}

// Start begins the background flush goroutine.
func (b *Batcher) Start() {
	b.wg.Add(1)
	go b.run()
}

// Stop signals the batcher to stop and waits for pending flushes.
func (b *Batcher) Stop() {
	close(b.stopCh)
	b.wg.Wait()
}

// Enqueue adds a message to the batch. The caller should wait on msg.Done.
func (b *Batcher) Enqueue(msg *MessageBatch) {
	b.pending <- msg
}

// run is the background goroutine that collects and flushes batches.
func (b *Batcher) run() {
	defer b.wg.Done()

	var batch []*MessageBatch
	var timer *time.Timer
	var timerCh <-chan time.Time

	resetTimer := func() {
		if timer != nil {
			timer.Stop()
		}
		timer = time.NewTimer(flushInterval)
		timerCh = timer.C
	}

	flush := func() {
		if len(batch) == 0 {
			return
		}
		if timer != nil {
			timer.Stop()
			timerCh = nil
		}

		// Perform the batch insert
		err := b.flushBatch(batch)

		// Signal all waiting requests
		for _, msg := range batch {
			msg.Done <- err
			close(msg.Done)
		}

		batch = batch[:0]
	}

	for {
		select {
		case msg := <-b.pending:
			if len(batch) == 0 {
				resetTimer()
			}
			batch = append(batch, msg)
			if len(batch) >= batchSize {
				flush()
			}

		case <-timerCh:
			flush()

		case <-b.stopCh:
			// Drain remaining messages
			close(b.pending)
			for msg := range b.pending {
				batch = append(batch, msg)
			}
			flush()
			return
		}
	}
}

// flushBatch inserts all messages using pgx.CopyFrom for efficiency.
func (b *Batcher) flushBatch(batch []*MessageBatch) error {
	if len(batch) == 0 {
		return nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	pool := b.db.Pool()
	if pool == nil {
		return nil
	}

	// Use CopyFrom for efficient bulk insert into messages table (3NF schema, A6+)
	// CopyFrom is significantly faster than individual INSERTs or even batch INSERT
	_, err := pool.CopyFrom(
		ctx,
		pgx.Identifier{"messages"},
		[]string{"channel_id", "id", "author_id", "content", "created_at"},
		pgx.CopyFromSlice(len(batch), func(i int) ([]any, error) {
			msg := batch[i]
			return []any{msg.ChannelID, msg.ID, msg.AuthorID, msg.Content, msg.CreatedAt}, nil
		}),
	)

	if err != nil {
		log.Printf("batcher: CopyFrom failed: %v", err)
		return err
	}

	log.Printf("batcher: flushed %d messages", len(batch))
	return nil
}

// microBatchSteps are the ablation steps that use the micro-batch writer.
var microBatchSteps = map[string]bool{
	"A10": true,
	"A11": true,
	"A12": true,
	"A13": true,
}

// UsesMicroBatch returns true if the given step should use the micro-batch writer.
func UsesMicroBatch(step string) bool {
	return microBatchSteps[step]
}
