package handler

import (
	"context"
	"errors"
	"log"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/aidantiu/DBMS-Larp/api/store"
)

const (
	// batchSize is the max rows before a forced flush.
	batchSize = 500
	// flushInterval is the max time since first row before a forced flush.
	flushInterval = 15 * time.Millisecond
	// flushTimeout bounds one flush, including the per-row fallback.
	flushTimeout = 5 * time.Second
	// batchStep picks the SQL variants: A10 and later share the 3NF schema.
	batchStep = "A11"
)

var (
	// ErrBatcherClosed is returned by Enqueue once Stop has been called.
	ErrBatcherClosed = errors.New("messaging: batch writer stopped")
	// errNotWritable means the channel does not exist or the author is not a
	// member of its server; the same writer fails the same way at A6 and A10.
	errNotWritable = errors.New("messaging: channel not found or author is not a server member")
	// errNoDatabase is the batch result when the batcher has no connection source.
	errNoDatabase = errors.New("messaging: database not configured")
)

// BatchResult is what a writer learns once its batch has committed or failed.
type BatchResult struct {
	Err     error   // nil after commit; errNotWritable for a rejected row
	QueueMs float64 // time the row waited before its flush started
	DBMs    float64 // time the flush took, shared by every row in it
}

// MessageBatch is a pending message insert with a channel to signal completion.
type MessageBatch struct {
	ChannelID int64
	ID        int64
	AuthorID  int64
	Content   string
	CreatedAt time.Time
	Done      chan BatchResult // buffered (1); receives exactly one result after commit or failure

	enqueued time.Time
}

// Batcher buffers message inserts and flushes them in batches using COPY.
// Used in A10+ for high-throughput message writes.
type Batcher struct {
	conns   Conns
	queries *Queries
	pending chan *MessageBatch
	wg      sync.WaitGroup

	mu     sync.RWMutex // guards closed and the close of pending against concurrent Enqueue
	closed bool
}

// NewBatcher creates a batcher that writes through pooled connections from conns.
// Call Start() to begin processing.
func NewBatcher(conns Conns, queries *Queries) *Batcher {
	return &Batcher{
		conns:   conns,
		queries: queries,
		pending: make(chan *MessageBatch, batchSize*2),
	}
}

// Start begins the background flush goroutine.
func (b *Batcher) Start() {
	b.wg.Add(1)
	go b.run()
}

// Stop rejects new rows, flushes the ones already queued and waits for the commit.
func (b *Batcher) Stop() {
	b.mu.Lock()
	if !b.closed {
		b.closed = true
		close(b.pending)
	}
	b.mu.Unlock()
	b.wg.Wait()
}

// Enqueue adds a message to the batch; the caller then waits on msg.Done.
// It fails with ErrBatcherClosed after Stop and with ctx's error if the queue stays full.
func (b *Batcher) Enqueue(ctx context.Context, msg *MessageBatch) error {
	b.mu.RLock()
	defer b.mu.RUnlock()
	if b.closed {
		return ErrBatcherClosed
	}
	msg.enqueued = time.Now()
	select {
	case b.pending <- msg:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// run is the background goroutine that collects and flushes batches.
func (b *Batcher) run() {
	defer b.wg.Done()

	var batch []*MessageBatch
	timer := time.NewTimer(flushInterval)
	timer.Stop()

	flush := func() {
		timer.Stop() // Go 1.23+ timers: no stale tick survives Stop or Reset
		if len(batch) > 0 {
			b.flush(batch)
			clear(batch)
			batch = batch[:0]
		}
	}

	for {
		select {
		case msg, ok := <-b.pending:
			if !ok { // Stop closed the queue: everything queued has been read
				flush()
				return
			}
			if len(batch) == 0 {
				timer.Reset(flushInterval)
			}
			batch = append(batch, msg)
			if len(batch) >= batchSize {
				flush()
			}
		case <-timer.C:
			flush()
		}
	}
}

// flush writes the batch and signals every writer with its own outcome.
func (b *Batcher) flush(batch []*MessageBatch) {
	start := time.Now()
	ctx, cancel := context.WithTimeout(context.Background(), flushTimeout)
	defer cancel()

	errs := b.write(ctx, batch)
	dbMs := msSince(start)
	for i, msg := range batch {
		msg.Done <- BatchResult{
			Err:     errs[i],
			QueueMs: float64(start.Sub(msg.enqueued).Microseconds()) / 1000,
			DBMs:    dbMs,
		}
	}
}

// write commits the batch and returns one error per row (nil = committed).
func (b *Batcher) write(ctx context.Context, batch []*MessageBatch) []error {
	errs := make([]error, len(batch))
	fill := func(err error) []error {
		for i := range errs {
			errs[i] = err
		}
		return errs
	}
	if b.conns == nil || b.queries == nil {
		return fill(errNoDatabase)
	}
	db, done, err := b.conns.Conn(ctx, batchStep)
	if err != nil {
		log.Printf("batcher: connection: %v", err)
		return fill(err)
	}
	defer done()

	if err := b.copyBatch(ctx, db, batch, errs); err != nil {
		// COPY is all or nothing. Retry row by row so one bad row, such as a
		// duplicate ID, cannot fail its neighbours.
		log.Printf("batcher: COPY of %d rows failed, retrying row by row: %v", len(batch), err)
		b.insertEach(ctx, db, batch, errs)
		return errs
	}
	log.Printf("batcher: flushed %d messages", len(batch))
	return errs
}

// copyBatch authorizes the rows with the registered membership query, then COPYs
// the authorized ones into messages in the same transaction. Rejected rows get
// errNotWritable in errs; COPY or commit failure leaves errs untouched.
func (b *Batcher) copyBatch(ctx context.Context, db store.DB, batch []*MessageBatch, errs []error) error {
	channels := make([]int64, len(batch))
	authors := make([]int64, len(batch))
	for i, msg := range batch {
		channels[i], authors[i] = msg.ChannelID, msg.AuthorID
	}

	tx, err := db.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(context.WithoutCancel(ctx)) }() // no-op after Commit

	rows, err := b.queries.Query(ctx, tx, "message_batch_members", batchStep, channels, authors)
	if err != nil {
		return err
	}
	allowed := make([]bool, len(batch))
	for rows.Next() {
		var ordinal int
		if err := rows.Scan(&ordinal); err != nil {
			rows.Close()
			return err
		}
		allowed[ordinal-1] = true
	}
	if err := rows.Err(); err != nil {
		return err
	}

	var ok []*MessageBatch
	for i, msg := range batch {
		if allowed[i] {
			ok = append(ok, msg)
		}
	}
	if len(ok) > 0 {
		_, err = tx.CopyFrom(ctx, pgx.Identifier{"messages"},
			[]string{"channel_id", "id", "author_id", "content", "created_at"},
			pgx.CopyFromSlice(len(ok), func(i int) ([]any, error) {
				m := ok[i]
				return []any{m.ChannelID, m.ID, m.AuthorID, m.Content, m.CreatedAt}, nil
			}))
		if err != nil {
			return err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	for i := range batch {
		if !allowed[i] {
			errs[i] = errNotWritable
		}
	}
	return nil
}

// insertEach is the fallback after a failed COPY: one autocommit insert per row
// with the same membership check as the A6 write path.
func (b *Batcher) insertEach(ctx context.Context, db store.DB, batch []*MessageBatch, errs []error) {
	for i, msg := range batch {
		var id int64
		err := b.queries.QueryRow(ctx, db, "message_insert", batchStep,
			msg.ChannelID, msg.ID, msg.AuthorID, msg.Content, msg.CreatedAt).Scan(&id, new(int64), new(int64), new(string), new(time.Time))
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			errs[i] = errNotWritable
		case err != nil:
			errs[i] = err
		}
	}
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
