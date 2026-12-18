// Package handler implements HTTP handlers for discovery and messaging.
package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/aidantiu/DBMS-Larp/api/cache"
	"github.com/aidantiu/DBMS-Larp/api/middleware"
	"github.com/aidantiu/DBMS-Larp/api/model"
	"github.com/aidantiu/DBMS-Larp/api/rank"
	"github.com/aidantiu/DBMS-Larp/api/snowflake"
	"github.com/aidantiu/DBMS-Larp/api/store"
)

// offsetModes are the steps that still page with OFFSET; keyset history starts at A3.
var offsetModes = map[string]bool{"A0": true, "A1": true, "A1b": true, "A2": true}

// oldestWindow is the fixed size of the Jump to Oldest window.
const oldestWindow = 50

// maxBodyBytes caps a send request body.
const maxBodyBytes = 64 << 10

// errNoRank means a message author has no rating in the channel's server, so no
// rank of at least 1 exists to show. It is a data problem, never rank 0.
var errNoRank = errors.New("messaging: author has no rank in this server")

// Messaging holds dependencies for messaging handlers.
type Messaging struct {
	conns   Conns    // per-request connections (A0) or pool (A1 onward); nil answers 503
	queries *Queries // JC's named queries
	ids     *snowflake.Node
	batcher *Batcher     // micro-batch writer for A10+ (nil without a database)
	cache   *cache.Cache // latest-page cache for Mode 3 (nil if Redis unavailable)
}

// NewMessaging creates the messaging handlers. conns and queries may be nil when
// DATABASE_URL is unset; every route then answers 503 after validating its input.
// With a database it starts the micro-batch writer used from A10.
func NewMessaging(conns Conns, queries *Queries, ids *snowflake.Node) *Messaging {
	m := &Messaging{conns: conns, queries: queries, ids: ids}
	if conns != nil && queries != nil {
		m.batcher = NewBatcher(conns, queries)
		m.batcher.Start()
	}
	return m
}

// SetCache configures the latest-page cache for Mode 3.
// Call after NewMessaging if Redis is available.
func (m *Messaging) SetCache(c *cache.Cache) {
	m.cache = c
}

// Close flushes the batcher's queued writes, then closes the cache. Call it
// after the HTTP server has drained so no request is still waiting on a batch.
func (m *Messaging) Close() {
	if m.batcher != nil {
		m.batcher.Stop()
	}
	if m.cache != nil {
		_ = m.cache.Close() // #nosec G104 -- best-effort close on shutdown
	}
}

// writeJSON writes a JSON response with the given status code.
func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("failed to encode response: %v", err)
	}
}

// writeError writes a JSON error response.
func writeError(w http.ResponseWriter, code int, message string) {
	writeJSON(w, code, map[string]string{"error": message})
}

// idPattern matches the OpenAPI Id schema: positive signed-int64 Snowflake in decimal.
var idPattern = regexp.MustCompile(`^[1-9][0-9]{0,18}$`)

// pathID returns the named path value if it is a valid Id, else writes 400.
func pathID(w http.ResponseWriter, r *http.Request, name string) (string, bool) {
	id := r.PathValue(name)
	if !idPattern.MatchString(id) {
		writeError(w, http.StatusBadRequest, "invalid "+name)
		return "", false
	}
	return id, true
}

// queryInt parses an optional integer query parameter within [lo, hi].
// Absent returns def; malformed or out of range writes 400.
func queryInt(w http.ResponseWriter, r *http.Request, name string, def, lo, hi int) (int, bool) {
	raw := r.URL.Query().Get(name)
	if raw == "" {
		return def, true
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v < lo || v > hi {
		writeError(w, http.StatusBadRequest, "invalid "+name)
		return 0, false
	}
	return v, true
}

// session is one request's step, connection and rank service.
type session struct {
	db    store.DB // statements add their duration to the request's db timing
	done  func()   // gives the connection back; nil while none is held
	step  string
	ranks rank.Service
	t     *middleware.Timing
}

// release gives the connection back; it is safe to call twice.
func (s *session) release() {
	if s.done != nil {
		s.done()
		s.done = nil
	}
}

// begin resolves the step and, unless lazy, borrows the step's connection: A0
// opens a fresh one, later steps take one from the pool. It writes the error
// response itself. A lazy session holds no connection until open is called, for
// writers that must not sit on a pooled connection while they wait for a batch.
// Redis ranks (A12, A13) are not built, so those steps answer 503 like the
// leaderboard does instead of serving ranks from another backend.
func (m *Messaging) begin(w http.ResponseWriter, r *http.Request, lazy bool) (*session, bool) {
	step := middleware.ModeFromContext(r.Context())
	kind, err := rank.KindFor(step)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid X-DB-Mode")
		return nil, false
	}
	if kind == rank.Redis {
		writeError(w, http.StatusServiceUnavailable, rank.ErrModeUnavailable.Error())
		return nil, false
	}
	if m.conns == nil || m.queries == nil {
		writeError(w, http.StatusServiceUnavailable, "database not configured")
		return nil, false
	}
	s := &session{step: step, t: middleware.TimingFromContext(r.Context())}
	if !lazy {
		if err := m.open(r.Context(), s); err != nil {
			m.fail(w, err)
			return nil, false
		}
	}
	return s, true
}

// open borrows the session's connection and builds its rank service.
func (m *Messaging) open(ctx context.Context, s *session) error {
	start := time.Now()
	db, done, err := m.conns.Conn(ctx, s.step)
	s.t.DBMs += msSince(start) // A0's connection setup is part of its cost
	if err != nil {
		return err
	}
	s.db, s.done = timedDB{DB: db, t: s.t}, done
	if s.ranks, err = rank.New(s.db, s.step); err != nil {
		s.release()
		return err
	}
	return nil
}

// fail maps domain and Postgres errors to the contract's status codes.
func (m *Messaging) fail(w http.ResponseWriter, err error) {
	var pgErr *pgconn.PgError
	switch {
	case errors.Is(err, pgx.ErrNoRows), errors.Is(err, errNotWritable):
		writeError(w, http.StatusNotFound, "not found")
	case errors.Is(err, rank.ErrModeUnavailable):
		writeError(w, http.StatusServiceUnavailable, err.Error())
	case errors.Is(err, ErrBatcherClosed):
		writeError(w, http.StatusServiceUnavailable, "server is shutting down")
	case errors.As(err, &pgErr) && pgErr.Code == "23503": // foreign key: unknown channel or user
		writeError(w, http.StatusNotFound, "not found")
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, context.Canceled):
		writeError(w, http.StatusServiceUnavailable, "request timed out")
	default:
		log.Printf("messaging: %v", err)
		writeError(w, http.StatusInternalServerError, "internal error")
	}
}

// ListChannels handles GET /servers/{serverId}/channels
// Returns channels grouped by category for the given server.
func (m *Messaging) ListChannels(w http.ResponseWriter, r *http.Request) {
	serverID, ok := pathInt64(w, r, "serverId")
	if !ok {
		return
	}
	s, ok := m.begin(w, r, false)
	if !ok {
		return
	}
	defer s.release()

	rows, err := m.queries.Query(r.Context(), s.db, "server_channels", s.step, serverID)
	if err != nil {
		m.fail(w, err)
		return
	}
	defer rows.Close()

	channels := []model.ChannelResponse{}
	for rows.Next() {
		var id, srvID int64
		var name string
		var category *string
		if err := rows.Scan(&id, &srvID, &name, &category); err != nil {
			m.fail(w, err)
			return
		}
		channels = append(channels, model.ChannelResponse{
			ID:       strconv.FormatInt(id, 10),
			ServerID: strconv.FormatInt(srvID, 10),
			Name:     name,
			Category: category,
		})
	}
	if err := rows.Err(); err != nil {
		m.fail(w, err)
		return
	}
	rows.Close()
	if len(channels) == 0 && !serverExists(r.Context(), s.db, serverID) {
		writeError(w, http.StatusNotFound, "server not found")
		return
	}

	writeJSON(w, http.StatusOK, model.ChannelList{Channels: channels})
}

// historyQuery picks the named query and its arguments for one page of history.
// OFFSET steps (A0 to A2) read page 1 with channel_page and deeper pages with
// channel_history_offset; keyset steps (A3 on) read the latest page with
// channel_page and older ones with channel_history after the before cursor.
func historyQuery(step string, channel, before int64, page, limit int) (string, []any) {
	if offsetModes[step] {
		if page == 1 {
			return "channel_page", []any{channel, limit}
		}
		return "channel_history_offset", []any{channel, page, limit}
	}
	if before == 0 {
		return "channel_page", []any{channel, limit}
	}
	return "channel_history", []any{channel, before, limit}
}

// messagePage is a window of messages plus the server they belong to; ranks are
// attached per request, so cached pages carry none.
type messagePage struct {
	ServerID int64 `json:"server_id"`
	model.MessagesPage
}

// fetchWindow runs a message query that returns up to limit+1 rows, trims to
// limit and reports whether the extra row existed. An empty window needs the
// channel's server and existence, so it falls back to channel_context
// (pgx.ErrNoRows for an unknown channel).
func (m *Messaging) fetchWindow(ctx context.Context, db store.DB, step, name string, args []any, limit int, channel int64) (msgs []model.MessageResponse, serverID int64, extra bool, err error) {
	rows, err := m.queries.Query(ctx, db, name, step, args...)
	if err != nil {
		return nil, 0, false, err
	}
	defer rows.Close()
	msgs = []model.MessageResponse{}
	for rows.Next() {
		var id, chID, srvID, authorID int64
		var authorName, content string
		var createdAt time.Time
		if err := rows.Scan(&id, &chID, &srvID, &authorID, &authorName, &content, &createdAt); err != nil {
			return nil, 0, false, err
		}
		serverID = srvID
		msgs = append(msgs, model.MessageResponse{
			ID:        strconv.FormatInt(id, 10),
			ChannelID: strconv.FormatInt(chID, 10),
			Content:   content,
			CreatedAt: createdAt,
			Author:    model.Author{ID: strconv.FormatInt(authorID, 10), Name: authorName},
		})
	}
	if err := rows.Err(); err != nil {
		return nil, 0, false, err
	}
	rows.Close()
	if extra = len(msgs) > limit; extra {
		msgs = msgs[:limit]
	}
	if len(msgs) == 0 {
		if err := m.queries.QueryRow(ctx, db, "channel_context", step, channel).Scan(new(int64), &serverID, new(string)); err != nil {
			return nil, 0, false, err
		}
	}
	return msgs, serverID, extra, nil
}

// loadPage reads one page of channel history with the step's pagination form.
func (m *Messaging) loadPage(ctx context.Context, db store.DB, step string, channel, before int64, page, limit int) (*messagePage, error) {
	name, args := historyQuery(step, channel, before, page, limit)
	msgs, serverID, more, err := m.fetchWindow(ctx, db, step, name, args, limit, channel)
	if err != nil {
		return nil, err
	}
	out := &messagePage{ServerID: serverID, MessagesPage: model.MessagesPage{Messages: msgs, HasMore: more}}
	if more {
		if offsetModes[step] {
			next := page + 1
			out.NextPage = &next
		} else {
			oldest := msgs[len(msgs)-1].ID
			out.NextBefore = &oldest
		}
	}
	return out, nil
}

// attachRanks sets every author's live rank and MMR from the rank service: one
// query per page from A4, one per author before that. An author without a rank
// is an error; the contract has no rank below 1.
func attachRanks(ctx context.Context, svc rank.Service, serverID int64, msgs []model.MessageResponse) error {
	if len(msgs) == 0 {
		return nil
	}
	authors := make([]int64, len(msgs))
	for i := range msgs {
		id, err := strconv.ParseInt(msgs[i].Author.ID, 10, 64)
		if err != nil {
			return err
		}
		authors[i] = id
	}
	ranks, err := svc.RanksFor(ctx, serverID, authors)
	if err != nil {
		return err
	}
	for i := range msgs {
		rk, ok := ranks[authors[i]]
		if !ok {
			return fmt.Errorf("%w: user %d, server %d", errNoRank, authors[i], serverID)
		}
		msgs[i].Author.Rank = int(rk.Rank)
		msgs[i].Author.MMR = rk.MMR
	}
	return nil
}

// ListMessages handles GET /channels/{channelId}/messages
// Query params: before (keyset cursor, A3+) or page (OFFSET, before A3), limit (1-50, default 50).
func (m *Messaging) ListMessages(w http.ResponseWriter, r *http.Request) {
	channelID, ok := pathID(w, r, "channelId")
	if !ok {
		return
	}
	before := r.URL.Query().Get("before")
	if before != "" && !idPattern.MatchString(before) {
		writeError(w, http.StatusBadRequest, "invalid before")
		return
	}
	limit, ok := queryInt(w, r, "limit", 50, 1, 50)
	if !ok {
		return
	}
	page, ok := queryInt(w, r, "page", 1, 1, 1<<30)
	if !ok {
		return
	}

	step := middleware.ModeFromContext(r.Context())
	offsetPaging := offsetModes[step]
	if offsetPaging && before != "" {
		writeError(w, http.StatusBadRequest, "before requires step A3 or later")
		return
	}
	if !offsetPaging && r.URL.Query().Has("page") {
		writeError(w, http.StatusBadRequest, "page is only valid before step A3")
		return
	}

	s, ok := m.begin(w, r, false)
	if !ok {
		return
	}
	defer s.release()

	channel, _ := strconv.ParseInt(channelID, 10, 64) // validated by pathID
	beforeID, _ := strconv.ParseInt(before, 10, 64)

	var mp *messagePage
	var err error
	if cache.UsesCache(step) && m.cache != nil {
		mp, err = m.cachedPage(r.Context(), s, channelID, before, channel, beforeID, page, limit)
	} else {
		mp, err = m.loadPage(r.Context(), s.db, step, channel, beforeID, page, limit)
	}
	if err != nil {
		m.fail(w, err)
		return
	}
	// Ranks are read per request, never from the cache, so they are never stale.
	if err := attachRanks(r.Context(), s.ranks, mp.ServerID, mp.Messages); err != nil {
		m.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, mp.MessagesPage)
}

// cachedPage serves a page through the Mode 3 cache and singleflight. The shared
// fetch runs detached from this request, so it takes its own connection.
func (m *Messaging) cachedPage(ctx context.Context, s *session, channelID, before string, channel, beforeID int64, page, limit int) (*messagePage, error) {
	var fetchDB float64 // written by the fetch before Page returns it; read only on success
	start := time.Now()
	raw, _, err := m.cache.Page(ctx, s.step, channelID, before, limit, func(fctx context.Context) ([]byte, error) {
		ft := &middleware.Timing{}
		defer func() { fetchDB = ft.DBMs }()
		cstart := time.Now()
		db, done, err := m.conns.Conn(fctx, s.step)
		ft.DBMs += msSince(cstart)
		if err != nil {
			return nil, err
		}
		defer done()
		mp, err := m.loadPage(fctx, timedDB{DB: db, t: ft}, s.step, channel, beforeID, page, limit)
		if err != nil {
			return nil, err
		}
		return json.Marshal(mp)
	})
	if err != nil {
		return nil, err
	}
	// Time in Redis is the cache call minus the database work it triggered.
	s.t.DBMs += fetchDB
	s.t.RedisMs += max(0, msSince(start)-fetchDB)
	var mp messagePage
	if err := json.Unmarshal(raw, &mp); err != nil {
		return nil, err
	}
	return &mp, nil
}

// OldestMessages handles GET /channels/{channelId}/messages/oldest
// Returns the oldest 50 messages in the channel, newest first (for "Jump to Oldest").
// Nothing is older than that window, so has_more is false and both cursors are null.
func (m *Messaging) OldestMessages(w http.ResponseWriter, r *http.Request) {
	channelID, ok := pathID(w, r, "channelId")
	if !ok {
		return
	}
	s, ok := m.begin(w, r, false)
	if !ok {
		return
	}
	defer s.release()

	channel, _ := strconv.ParseInt(channelID, 10, 64)
	msgs, serverID, _, err := m.fetchWindow(r.Context(), s.db, s.step, "channel_oldest", []any{channel, oldestWindow}, oldestWindow, channel)
	if err != nil {
		m.fail(w, err)
		return
	}
	slices.Reverse(msgs) // the query reads oldest first; the contract displays newest first
	if err := attachRanks(r.Context(), s.ranks, serverID, msgs); err != nil {
		m.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, model.MessagesPage{Messages: msgs})
}

// SendMessage handles POST /channels/{channelId}/messages
// Creates a new message in the channel.
func (m *Messaging) SendMessage(w http.ResponseWriter, r *http.Request) {
	channelID, ok := pathID(w, r, "channelId")
	if !ok {
		return
	}

	var req model.SendMessageRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if strings.TrimSpace(req.Content) == "" {
		writeError(w, http.StatusBadRequest, "content is required")
		return
	}
	if !utf8.ValidString(req.Content) || strings.ContainsRune(req.Content, 0) {
		writeError(w, http.StatusBadRequest, "content is not valid text") // Postgres text cannot hold NUL
		return
	}

	// Identity middleware has already validated X-User-Id.
	userID, _ := strconv.ParseInt(middleware.UserIDFromContext(r.Context()), 10, 64)
	channel, _ := strconv.ParseInt(channelID, 10, 64)

	s, ok := m.begin(w, r, UsesMicroBatch(middleware.ModeFromContext(r.Context())))
	if !ok {
		return
	}
	defer s.release()

	id, err := m.ids.Generate()
	if err != nil {
		log.Printf("snowflake: %v", err)
		writeError(w, http.StatusServiceUnavailable, "id generation unavailable")
		return
	}
	createdAt := snowflake.Time(id)

	if UsesMicroBatch(s.step) {
		// No connection is held while the row waits for its batch: the writer needs one too.
		err = m.sendBatched(r.Context(), s, channel, id, userID, req.Content, createdAt)
		if err == nil {
			err = m.open(r.Context(), s)
		}
	} else {
		// A0-A5 insert into messages_raw, A6-A9 into messages, both with the membership check.
		err = m.queries.QueryRow(r.Context(), s.db, "message_insert", s.step, channel, id, userID, req.Content, createdAt).
			Scan(new(int64), new(int64), new(int64), new(string), new(time.Time))
	}
	if err != nil {
		m.fail(w, err)
		return
	}

	// Committed: drop the channel's cached pages (Mode 3 only), then build the response.
	if cache.UsesCache(s.step) && m.cache != nil {
		start := time.Now()
		if err := m.cache.InvalidateChannel(r.Context(), channelID); err != nil {
			log.Printf("cache: invalidate channel %d: %v", channel, err) // stale for at most the TTL
		}
		s.t.RedisMs += msSince(start)
	}

	var serverID int64
	if err := m.queries.QueryRow(r.Context(), s.db, "channel_context", s.step, channel).Scan(new(int64), &serverID, new(string)); err != nil {
		m.fail(w, err)
		return
	}
	var name string
	if err := m.queries.QueryRow(r.Context(), s.db, "current_user", s.step, userID).Scan(new(int64), &name); err != nil {
		m.fail(w, err)
		return
	}
	msg := []model.MessageResponse{{
		ID:        strconv.FormatInt(id, 10),
		ChannelID: channelID,
		Content:   req.Content,
		CreatedAt: createdAt,
		Author:    model.Author{ID: strconv.FormatInt(userID, 10), Name: name},
	}}
	if err := attachRanks(r.Context(), s.ranks, serverID, msg); err != nil {
		m.fail(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, msg[0])
}

// sendBatched queues the write for the micro-batch writer and waits for its commit.
func (m *Messaging) sendBatched(ctx context.Context, s *session, channel, id, author int64, content string, createdAt time.Time) error {
	if m.batcher == nil {
		return errNoDatabase
	}
	done := make(chan BatchResult, 1)
	if err := m.batcher.Enqueue(ctx, &MessageBatch{
		ChannelID: channel, ID: id, AuthorID: author, Content: content, CreatedAt: createdAt, Done: done,
	}); err != nil {
		return err
	}
	var res BatchResult
	select {
	case res = <-done: // commit-before-acknowledge
	case <-ctx.Done():
		return ctx.Err()
	}
	s.t.QueueMs += res.QueueMs
	s.t.DBMs += res.DBMs
	return res.Err
}

// SearchMessages handles GET /servers/{serverId}/search
// Query params: q (search text), limit (1-25, default 25)
func (m *Messaging) SearchMessages(w http.ResponseWriter, r *http.Request) {
	serverID, ok := pathInt64(w, r, "serverId")
	if !ok {
		return
	}
	query := r.URL.Query().Get("q")
	if strings.TrimSpace(query) == "" {
		writeError(w, http.StatusBadRequest, "q parameter is required")
		return
	}
	limit, ok := queryInt(w, r, "limit", 25, 1, 25)
	if !ok {
		return
	}
	s, ok := m.begin(w, r, false)
	if !ok {
		return
	}
	defer s.release()

	// server_search variants: A0-A5 raw LIKE, A6 substring, A7-A8 full text, A8b+ guild index.
	rows, err := m.queries.Query(r.Context(), s.db, "server_search", s.step, serverID, query, limit)
	if err != nil {
		m.fail(w, err)
		return
	}
	defer rows.Close()

	msgs := []model.MessageResponse{}
	for rows.Next() {
		var id, chID, srvID, authorID int64
		var authorName, content string
		var createdAt time.Time
		if err := rows.Scan(&id, &chID, &srvID, &authorID, &authorName, &content, &createdAt); err != nil {
			m.fail(w, err)
			return
		}
		msgs = append(msgs, model.MessageResponse{
			ID:        strconv.FormatInt(id, 10),
			ChannelID: strconv.FormatInt(chID, 10),
			Content:   content,
			CreatedAt: createdAt,
			Author:    model.Author{ID: strconv.FormatInt(authorID, 10), Name: authorName},
		})
	}
	if err := rows.Err(); err != nil {
		m.fail(w, err)
		return
	}
	rows.Close()
	if len(msgs) == 0 && !serverExists(r.Context(), s.db, serverID) {
		writeError(w, http.StatusNotFound, "server not found")
		return
	}
	if err := attachRanks(r.Context(), s.ranks, serverID, msgs); err != nil {
		m.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, model.SearchResult{Messages: msgs})
}

// RegisterRoutes registers all messaging routes on the given mux.
// The mux must sit behind the Identity and Mode middleware.
func (m *Messaging) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /me", m.currentUser)
	mux.HandleFunc("GET /me/servers", m.userServers)
	mux.HandleFunc("GET /servers/{serverId}/channels", m.ListChannels)
	mux.HandleFunc("GET /channels/{channelId}/messages", m.ListMessages)
	mux.HandleFunc("GET /channels/{channelId}/messages/oldest", m.OldestMessages)
	mux.HandleFunc("POST /channels/{channelId}/messages", m.SendMessage)
	mux.HandleFunc("GET /servers/{serverId}/search", m.SearchMessages)
}
