// Package handler implements HTTP handlers for the messaging API.
package handler

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"time"

	"github.com/aidantiu/DBMS-Larp/api/cache"
	"github.com/aidantiu/DBMS-Larp/api/middleware"
	"github.com/aidantiu/DBMS-Larp/api/model"
	"github.com/aidantiu/DBMS-Larp/api/rank"
	"github.com/aidantiu/DBMS-Larp/api/snowflake"
)

// offsetModes are the steps that still page with OFFSET; keyset history starts at A3.
var offsetModes = map[string]bool{"A0": true, "A1": true, "A1b": true, "A2": true}

// Messaging holds dependencies for messaging handlers.
type Messaging struct {
	db      *DB
	ids     *snowflake.Node
	batcher *Batcher     // micro-batch writer for A10+ (nil if DB is nil)
	cache   *cache.Cache // latest-page cache for Mode 3 (nil if Redis unavailable)
}

// NewMessaging creates a new Messaging handler with database and snowflake ID generator.
// db may be nil for testing without a database.
// If db is non-nil, starts a background batcher for A10+ micro-batch writes.
func NewMessaging(db *DB, ids *snowflake.Node) *Messaging {
	m := &Messaging{db: db, ids: ids}
	if db != nil {
		// Start batcher for A10+ using the 3NF schema (A11 step queries work for A10+)
		m.batcher = NewBatcher(db, "A11")
		m.batcher.Start()
	}
	return m
}

// SetCache configures the latest-page cache for Mode 3.
// Call after NewMessaging if Redis is available.
func (m *Messaging) SetCache(c *cache.Cache) {
	m.cache = c
}

// Close stops the background batcher and closes the cache. Call when shutting down.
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

// ListChannels handles GET /servers/{serverId}/channels
// Returns channels grouped by category for the given server.
func (m *Messaging) ListChannels(w http.ResponseWriter, r *http.Request) {
	serverID, ok := pathID(w, r, "serverId")
	if !ok {
		return
	}

	// If no DB, return mock data for testing
	if m.db == nil {
		textChannels := "Text Channels"
		community := "Community"
		writeJSON(w, http.StatusOK, model.ChannelList{
			Channels: []model.ChannelResponse{
				{ID: "1001", ServerID: serverID, Name: "general", Category: &textChannels},
				{ID: "1002", ServerID: serverID, Name: "match-results", Category: &textChannels},
				{ID: "1003", ServerID: serverID, Name: "off-topic", Category: &community},
			},
		})
		return
	}

	step := middleware.ModeFromContext(r.Context())
	serverIDInt, _ := strconv.ParseInt(serverID, 10, 64)

	rows, err := m.db.Query(r.Context(), "server_channels", step, serverIDInt)
	if err != nil {
		log.Printf("server_channels query error: %v", err)
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer rows.Close()

	var channels []model.ChannelResponse
	for rows.Next() {
		var id, srvID int64
		var name string
		var category *string
		if err := rows.Scan(&id, &srvID, &name, &category); err != nil {
			log.Printf("server_channels scan error: %v", err)
			writeError(w, http.StatusInternalServerError, "database error")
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
		log.Printf("server_channels rows error: %v", err)
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}

	writeJSON(w, http.StatusOK, model.ChannelList{Channels: channels})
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

	// If no DB, return mock data for testing
	if m.db == nil {
		m.listMessagesMock(w, channelID, limit, page, offsetPaging)
		return
	}

	// Mode 3 (A12/A13): Use cache + singleflight for latest page
	if cache.UsesCache(step) && before == "" && m.cache != nil {
		cacheKey := cache.PageKey(step, channelID, before, limit)
		result, fromCache, err := m.cache.GetOrFetch(r.Context(), cacheKey, func() (any, error) {
			return m.fetchMessagesPage(r.Context(), step, channelID, "", limit, false)
		})
		if err != nil {
			log.Printf("cache fetch error: %v", err)
			writeError(w, http.StatusInternalServerError, "database error")
			return
		}

		// Record cache hit/miss in timing
		if fromCache {
			middleware.TimingFromContext(r.Context()).RedisMs = 0.1
		}

		// If result is already JSON bytes (from cache), write directly
		if jsonBytes, ok := result.([]byte); ok {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(jsonBytes) // #nosec G104,G705 -- error handled by http server; data is from our own JSON marshal
			return
		}

		// Otherwise it's a fresh MessagesPage
		writeJSON(w, http.StatusOK, result)
		return
	}

	channelIDInt, _ := strconv.ParseInt(channelID, 10, 64)

	// Get channel context (server_id) for rank lookups
	serverID, err := m.getChannelServerID(r.Context(), step, channelIDInt)
	if err != nil {
		log.Printf("channel_context error: %v", err)
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}

	// Query messages based on pagination mode
	var queryName string
	var args []any

	if offsetPaging {
		// A0-A2: OFFSET pagination
		if before == "" {
			// First page: use channel_page query
			queryName = "channel_page"
			args = []any{channelIDInt, limit}
		} else {
			// Subsequent pages: use channel_history_offset
			queryName = "channel_history_offset"
			args = []any{channelIDInt, page, limit}
		}
	} else {
		// A3+: keyset pagination
		if before == "" {
			// Latest page
			queryName = "channel_page"
			args = []any{channelIDInt, limit}
		} else {
			// History with cursor
			beforeInt, _ := strconv.ParseInt(before, 10, 64)
			queryName = "channel_history"
			args = []any{channelIDInt, beforeInt, limit}
		}
	}

	rows, err := m.db.Query(r.Context(), queryName, step, args...)
	if err != nil {
		log.Printf("%s query error: %v", queryName, err)
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer rows.Close()

	// Collect messages and author IDs
	var messages []model.MessageResponse
	var authorIDs []int64
	authorIDSet := make(map[int64]bool)

	for rows.Next() {
		var id, chID, srvID, authorID int64
		var authorName, content string
		var createdAt time.Time

		if err := rows.Scan(&id, &chID, &srvID, &authorID, &authorName, &content, &createdAt); err != nil {
			log.Printf("%s scan error: %v", queryName, err)
			writeError(w, http.StatusInternalServerError, "database error")
			return
		}

		messages = append(messages, model.MessageResponse{
			ID:        strconv.FormatInt(id, 10),
			ChannelID: strconv.FormatInt(chID, 10),
			Content:   content,
			CreatedAt: createdAt,
			Author: model.Author{
				ID:   strconv.FormatInt(authorID, 10),
				Name: authorName,
			},
		})

		if !authorIDSet[authorID] {
			authorIDSet[authorID] = true
			authorIDs = append(authorIDs, authorID)
		}
	}
	if err := rows.Err(); err != nil {
		log.Printf("%s rows error: %v", queryName, err)
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}

	// Fetch ranks for all authors on this page
	ranks := m.fetchPageRanks(r.Context(), step, serverID, authorIDs)
	for i := range messages {
		authorID, _ := strconv.ParseInt(messages[i].Author.ID, 10, 64)
		if rank, ok := ranks[authorID]; ok {
			messages[i].Author.Rank = rank.Rank
			messages[i].Author.MMR = rank.MMR
		}
	}

	// Build response with pagination
	// Query fetches limit+1 to detect hasMore
	hasMore := len(messages) > limit
	if hasMore {
		messages = messages[:limit]
	}

	resp := model.MessagesPage{
		Messages: messages,
		HasMore:  hasMore,
	}

	if hasMore && len(messages) > 0 {
		if offsetPaging {
			nextPage := page + 1
			resp.NextPage = &nextPage
		} else {
			lastID := messages[len(messages)-1].ID
			resp.NextBefore = &lastID
		}
	}

	writeJSON(w, http.StatusOK, resp)
}

// fetchMessagesPage fetches a page of messages from the database.
// Used by both direct requests and the cache fetch callback.
func (m *Messaging) fetchMessagesPage(ctx context.Context, step, channelID, before string, limit int, offsetPaging bool) (*model.MessagesPage, error) {
	channelIDInt, _ := strconv.ParseInt(channelID, 10, 64)

	// Get channel context (server_id) for rank lookups
	serverID, err := m.getChannelServerID(ctx, step, channelIDInt)
	if err != nil {
		return nil, err
	}

	// Determine query based on pagination mode
	var queryName string
	var args []any

	if before == "" {
		queryName = "channel_page"
		args = []any{channelIDInt, limit}
	} else {
		beforeInt, _ := strconv.ParseInt(before, 10, 64)
		queryName = "channel_history"
		args = []any{channelIDInt, beforeInt, limit}
	}

	rows, err := m.db.Query(ctx, queryName, step, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var messages []model.MessageResponse
	var authorIDs []int64
	authorIDSet := make(map[int64]bool)

	for rows.Next() {
		var id, chID, srvID, authorID int64
		var authorName, content string
		var createdAt time.Time

		if err := rows.Scan(&id, &chID, &srvID, &authorID, &authorName, &content, &createdAt); err != nil {
			return nil, err
		}

		messages = append(messages, model.MessageResponse{
			ID:        strconv.FormatInt(id, 10),
			ChannelID: strconv.FormatInt(chID, 10),
			Content:   content,
			CreatedAt: createdAt,
			Author: model.Author{
				ID:   strconv.FormatInt(authorID, 10),
				Name: authorName,
			},
		})

		if !authorIDSet[authorID] {
			authorIDSet[authorID] = true
			authorIDs = append(authorIDs, authorID)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Fetch ranks
	ranks := m.fetchPageRanks(ctx, step, serverID, authorIDs)
	for i := range messages {
		authorID, _ := strconv.ParseInt(messages[i].Author.ID, 10, 64)
		if rank, ok := ranks[authorID]; ok {
			messages[i].Author.Rank = rank.Rank
			messages[i].Author.MMR = rank.MMR
		}
	}

	// Build response
	hasMore := len(messages) > limit
	if hasMore {
		messages = messages[:limit]
	}

	resp := &model.MessagesPage{
		Messages: messages,
		HasMore:  hasMore,
	}

	if hasMore && len(messages) > 0 {
		lastID := messages[len(messages)-1].ID
		resp.NextBefore = &lastID
	}

	return resp, nil
}

// listMessagesMock returns mock data when DB is not available.
func (m *Messaging) listMessagesMock(w http.ResponseWriter, channelID string, limit, page int, offsetPaging bool) {
	now := time.Now()
	oldestID := "1789234567890123452"
	nextPage := page + 1
	mockMessages := model.MessagesPage{
		Messages: []model.MessageResponse{
			{ID: "1789234567890123456", ChannelID: channelID, Content: "gg wp", CreatedAt: now.Add(-1 * time.Minute), Author: model.Author{ID: "1789000000000000001", Name: "Faker", Rank: 1, MMR: 2150}},
			{ID: "1789234567890123455", ChannelID: channelID, Content: "nice game everyone", CreatedAt: now.Add(-2 * time.Minute), Author: model.Author{ID: "1789000000000000002", Name: "Chovy", Rank: 2, MMR: 2100}},
			{ID: "1789234567890123454", ChannelID: channelID, Content: "that baron call was clean", CreatedAt: now.Add(-3 * time.Minute), Author: model.Author{ID: "1789000000000000003", Name: "Zeus", Rank: 3, MMR: 2050}},
			{ID: "1789234567890123453", ChannelID: channelID, Content: "jungle diff", CreatedAt: now.Add(-4 * time.Minute), Author: model.Author{ID: "1789000000000000004", Name: "Canyon", Rank: 4, MMR: 2000}},
			{ID: "1789234567890123452", ChannelID: channelID, Content: "lets go next", CreatedAt: now.Add(-5 * time.Minute), Author: model.Author{ID: "1789000000000000005", Name: "Keria", Rank: 5, MMR: 1950}},
		},
		HasMore: true,
	}
	mockMessages.Messages = mockMessages.Messages[:min(limit, len(mockMessages.Messages))]
	if offsetPaging {
		mockMessages.NextPage = &nextPage
	} else {
		mockMessages.NextBefore = &oldestID
	}
	writeJSON(w, http.StatusOK, mockMessages)
}

// getChannelServerID returns the server_id for a channel.
func (m *Messaging) getChannelServerID(ctx context.Context, step string, channelID int64) (int64, error) {
	row, err := m.db.QueryRow(ctx, "channel_context", step, channelID)
	if err != nil {
		return 0, err
	}
	var id, serverID int64
	var name string
	if err := row.Scan(&id, &serverID, &name); err != nil {
		return 0, err
	}
	return serverID, nil
}

// rankInfo holds rank and MMR for an author.
type rankInfo struct {
	Rank int
	MMR  int
}

// fetchPageRanks batch-fetches ranks for a list of author IDs using Daniel's RankService.
// From A4 this is one query per page; before A4 it's one query per author.
func (m *Messaging) fetchPageRanks(ctx context.Context, step string, serverID int64, authorIDs []int64) map[int64]rankInfo {
	ranks := make(map[int64]rankInfo)
	if len(authorIDs) == 0 || m.db == nil {
		return ranks
	}

	// Use Daniel's RankService for consistent rank computation
	svc, err := rank.New(m.db.Pool(), step)
	if err != nil {
		log.Printf("rank.New error: %v", err)
		return ranks
	}

	rankMap, err := svc.RanksFor(ctx, serverID, authorIDs)
	if err != nil {
		log.Printf("RanksFor error: %v", err)
		return ranks
	}

	for userID, r := range rankMap {
		ranks[userID] = rankInfo{Rank: int(r.Rank), MMR: r.MMR}
	}

	return ranks
}

// OldestMessages handles GET /channels/{channelId}/messages/oldest
// Returns the oldest 50 messages in the channel (for "Jump to Oldest" button).
func (m *Messaging) OldestMessages(w http.ResponseWriter, r *http.Request) {
	channelID, ok := pathID(w, r, "channelId")
	if !ok {
		return
	}

	limit := 50 // Fixed at 50 for oldest endpoint
	step := middleware.ModeFromContext(r.Context())

	// If no DB, return mock data
	if m.db == nil {
		now := time.Now()
		newestID := "1000000000000000002"
		writeJSON(w, http.StatusOK, model.MessagesPage{
			Messages: []model.MessageResponse{
				{ID: "1000000000000000001", ChannelID: channelID, Content: "Welcome to the server!", CreatedAt: now.Add(-720 * time.Hour), Author: model.Author{ID: "1789000000000000001", Name: "Faker", Rank: 1, MMR: 2150}},
				{ID: "1000000000000000002", ChannelID: channelID, Content: "First match tonight at 8pm", CreatedAt: now.Add(-719 * time.Hour), Author: model.Author{ID: "1789000000000000002", Name: "Chovy", Rank: 2, MMR: 2100}},
			},
			HasMore:    true,
			NextBefore: &newestID,
		})
		return
	}

	channelIDInt, _ := strconv.ParseInt(channelID, 10, 64)

	// Get channel context for rank lookups
	serverID, err := m.getChannelServerID(r.Context(), step, channelIDInt)
	if err != nil {
		log.Printf("channel_context error: %v", err)
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}

	rows, err := m.db.Query(r.Context(), "channel_oldest", step, channelIDInt, limit)
	if err != nil {
		log.Printf("channel_oldest query error: %v", err)
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer rows.Close()

	var messages []model.MessageResponse
	var authorIDs []int64
	authorIDSet := make(map[int64]bool)

	for rows.Next() {
		var id, chID, srvID, authorID int64
		var authorName, content string
		var createdAt time.Time

		if err := rows.Scan(&id, &chID, &srvID, &authorID, &authorName, &content, &createdAt); err != nil {
			log.Printf("channel_oldest scan error: %v", err)
			writeError(w, http.StatusInternalServerError, "database error")
			return
		}

		messages = append(messages, model.MessageResponse{
			ID:        strconv.FormatInt(id, 10),
			ChannelID: strconv.FormatInt(chID, 10),
			Content:   content,
			CreatedAt: createdAt,
			Author: model.Author{
				ID:   strconv.FormatInt(authorID, 10),
				Name: authorName,
			},
		})

		if !authorIDSet[authorID] {
			authorIDSet[authorID] = true
			authorIDs = append(authorIDs, authorID)
		}
	}
	if err := rows.Err(); err != nil {
		log.Printf("channel_oldest rows error: %v", err)
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}

	// Fetch ranks
	ranks := m.fetchPageRanks(r.Context(), step, serverID, authorIDs)
	for i := range messages {
		authorID, _ := strconv.ParseInt(messages[i].Author.ID, 10, 64)
		if rank, ok := ranks[authorID]; ok {
			messages[i].Author.Rank = rank.Rank
			messages[i].Author.MMR = rank.MMR
		}
	}

	// Query fetches limit+1 to detect hasMore
	hasMore := len(messages) > limit
	if hasMore {
		messages = messages[:limit]
	}

	resp := model.MessagesPage{
		Messages: messages,
		HasMore:  hasMore,
	}

	// For oldest, the cursor points to the newest message on this page
	// so user can load messages after it
	if hasMore && len(messages) > 0 {
		lastID := messages[len(messages)-1].ID
		resp.NextBefore = &lastID
	}

	writeJSON(w, http.StatusOK, resp)
}

// SendMessage handles POST /channels/{channelId}/messages
// Creates a new message in the channel.
func (m *Messaging) SendMessage(w http.ResponseWriter, r *http.Request) {
	channelID, ok := pathID(w, r, "channelId")
	if !ok {
		return
	}

	var req model.SendMessageRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	if req.Content == "" {
		writeError(w, http.StatusBadRequest, "content is required")
		return
	}

	// Identity middleware has already validated X-User-Id.
	userID := middleware.UserIDFromContext(r.Context())

	id, err := m.ids.Generate()
	if err != nil {
		log.Printf("snowflake: %v", err)
		writeError(w, http.StatusServiceUnavailable, "id generation unavailable")
		return
	}

	step := middleware.ModeFromContext(r.Context())
	createdAt := snowflake.Time(id)

	// If no DB, return mock data
	if m.db == nil {
		writeJSON(w, http.StatusCreated, model.MessageResponse{
			ID:        strconv.FormatInt(id, 10),
			ChannelID: channelID,
			Content:   req.Content,
			CreatedAt: createdAt,
			Author:    model.Author{ID: userID, Name: "MockUser", Rank: 42, MMR: 1500},
		})
		return
	}

	channelIDInt, _ := strconv.ParseInt(channelID, 10, 64)
	userIDInt, _ := strconv.ParseInt(userID, 10, 64)

	// A10+ uses micro-batch writer for high-throughput writes
	if UsesMicroBatch(step) && m.batcher != nil {
		// Enqueue to batcher and wait for commit
		done := make(chan error, 1)
		m.batcher.Enqueue(&MessageBatch{
			ChannelID: channelIDInt,
			ID:        id,
			AuthorID:  userIDInt,
			Content:   req.Content,
			CreatedAt: createdAt,
			Done:      done,
		})

		// Wait for batch commit (commit-before-acknowledge)
		if err := <-done; err != nil {
			log.Printf("batcher commit error: %v", err)
			writeError(w, http.StatusServiceUnavailable, "write failed")
			return
		}

		// Message committed, build response
		m.sendMessageResponse(w, r, step, id, channelIDInt, userIDInt, req.Content, createdAt)
		return
	}

	// A0-A9: autocommit INSERT using mode-appropriate query
	// A0-A5: message_insert__raw (into messages_raw table)
	// A6-A9: message_insert__sql (into normalized messages table)
	row, err := m.db.QueryRow(r.Context(), "message_insert", step, channelIDInt, id, userIDInt, req.Content, createdAt)
	if err != nil {
		log.Printf("message_insert query error: %v", err)
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}

	var insertedID, insertedChannelID, insertedAuthorID int64
	var insertedContent string
	var insertedCreatedAt time.Time

	if err := row.Scan(&insertedID, &insertedChannelID, &insertedAuthorID, &insertedContent, &insertedCreatedAt); err != nil {
		log.Printf("message_insert scan error: %v", err)
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}

	// Get user info and rank
	serverID, _ := m.getChannelServerID(r.Context(), step, channelIDInt)
	ranks := m.fetchPageRanks(r.Context(), step, serverID, []int64{userIDInt})

	// Fetch user name from current_user query
	userName := "User"
	userRow, err := m.db.QueryRow(r.Context(), "current_user", step, userIDInt)
	if err == nil {
		var uid int64
		var uname string
		if userRow.Scan(&uid, &uname) == nil {
			userName = uname
		}
	}

	resp := model.MessageResponse{
		ID:        strconv.FormatInt(insertedID, 10),
		ChannelID: strconv.FormatInt(insertedChannelID, 10),
		Content:   insertedContent,
		CreatedAt: insertedCreatedAt,
		Author: model.Author{
			ID:   strconv.FormatInt(insertedAuthorID, 10),
			Name: userName,
		},
	}

	if rank, ok := ranks[userIDInt]; ok {
		resp.Author.Rank = rank.Rank
		resp.Author.MMR = rank.MMR
	}

	// Invalidate cache for this channel (Mode 3)
	if m.cache != nil {
		_ = m.cache.InvalidateChannel(r.Context(), channelID) // #nosec G104 -- best-effort cache invalidation
	}

	writeJSON(w, http.StatusCreated, resp)
}

// sendMessageResponse builds and sends the response for a created message.
// Used by both autocommit and micro-batch paths.
func (m *Messaging) sendMessageResponse(w http.ResponseWriter, r *http.Request, step string, id, channelID, userID int64, content string, createdAt time.Time) {
	// Get user info and rank
	serverID, _ := m.getChannelServerID(r.Context(), step, channelID)
	ranks := m.fetchPageRanks(r.Context(), step, serverID, []int64{userID})

	// Fetch user name
	userName := "User"
	userRow, err := m.db.QueryRow(r.Context(), "current_user", step, userID)
	if err == nil {
		var uid int64
		var uname string
		if userRow.Scan(&uid, &uname) == nil {
			userName = uname
		}
	}

	resp := model.MessageResponse{
		ID:        strconv.FormatInt(id, 10),
		ChannelID: strconv.FormatInt(channelID, 10),
		Content:   content,
		CreatedAt: createdAt,
		Author: model.Author{
			ID:   strconv.FormatInt(userID, 10),
			Name: userName,
		},
	}

	if rank, ok := ranks[userID]; ok {
		resp.Author.Rank = rank.Rank
		resp.Author.MMR = rank.MMR
	}

	// Invalidate cache for this channel (Mode 3)
	if m.cache != nil {
		_ = m.cache.InvalidateChannel(r.Context(), strconv.FormatInt(channelID, 10)) // #nosec G104 -- best-effort cache invalidation
	}

	writeJSON(w, http.StatusCreated, resp)
}

// SearchMessages handles GET /servers/{serverId}/search
// Query params: q (search text), limit (1-25, default 25)
func (m *Messaging) SearchMessages(w http.ResponseWriter, r *http.Request) {
	serverID, ok := pathID(w, r, "serverId")
	if !ok {
		return
	}

	query := r.URL.Query().Get("q")
	if query == "" {
		writeError(w, http.StatusBadRequest, "q parameter is required")
		return
	}

	limit, ok := queryInt(w, r, "limit", 25, 1, 25)
	if !ok {
		return
	}

	step := middleware.ModeFromContext(r.Context())

	// If no DB, return mock data
	if m.db == nil {
		now := time.Now()
		mockChannelID := "1001"
		mockMessages := []model.MessageResponse{
			{ID: "1789234567890100001", ChannelID: mockChannelID, Content: "that baron call was clean", CreatedAt: now.Add(-3 * time.Minute), Author: model.Author{ID: "1789000000000000003", Name: "Zeus", Rank: 3, MMR: 2050}},
			{ID: "1789234567890100002", ChannelID: mockChannelID, Content: "baron spawns in 2 mins", CreatedAt: now.Add(-10 * time.Minute), Author: model.Author{ID: "1789000000000000004", Name: "Canyon", Rank: 4, MMR: 2000}},
		}
		writeJSON(w, http.StatusOK, model.SearchResult{
			Messages: mockMessages[:min(limit, len(mockMessages))],
		})
		return
	}

	serverIDInt, _ := strconv.ParseInt(serverID, 10, 64)

	// server_search query uses different variants:
	// A0-A5: server_search__raw (LIKE substring)
	// A6: server_search__substring (LIKE with 3NF)
	// A7-A8: server_search__fts (tsvector full-text)
	// A8b+: server_search__guild (tsvector with server_id denormalized)
	rows, err := m.db.Query(r.Context(), "server_search", step, serverIDInt, query, limit)
	if err != nil {
		log.Printf("server_search query error: %v", err)
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}
	defer rows.Close()

	var messages []model.MessageResponse
	var authorIDs []int64
	authorIDSet := make(map[int64]bool)

	for rows.Next() {
		var id, chID, srvID, authorID int64
		var authorName, content string
		var createdAt time.Time

		if err := rows.Scan(&id, &chID, &srvID, &authorID, &authorName, &content, &createdAt); err != nil {
			log.Printf("server_search scan error: %v", err)
			writeError(w, http.StatusInternalServerError, "database error")
			return
		}

		messages = append(messages, model.MessageResponse{
			ID:        strconv.FormatInt(id, 10),
			ChannelID: strconv.FormatInt(chID, 10),
			Content:   content,
			CreatedAt: createdAt,
			Author: model.Author{
				ID:   strconv.FormatInt(authorID, 10),
				Name: authorName,
			},
		})

		if !authorIDSet[authorID] {
			authorIDSet[authorID] = true
			authorIDs = append(authorIDs, authorID)
		}
	}
	if err := rows.Err(); err != nil {
		log.Printf("server_search rows error: %v", err)
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}

	// Fetch ranks
	ranks := m.fetchPageRanks(r.Context(), step, serverIDInt, authorIDs)
	for i := range messages {
		authorID, _ := strconv.ParseInt(messages[i].Author.ID, 10, 64)
		if rank, ok := ranks[authorID]; ok {
			messages[i].Author.Rank = rank.Rank
			messages[i].Author.MMR = rank.MMR
		}
	}

	writeJSON(w, http.StatusOK, model.SearchResult{Messages: messages})
}

// RegisterRoutes registers all messaging routes on the given mux.
// The mux must sit behind the Identity and Mode middleware.
func (m *Messaging) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /servers/{serverId}/channels", m.ListChannels)
	mux.HandleFunc("GET /channels/{channelId}/messages", m.ListMessages)
	mux.HandleFunc("GET /channels/{channelId}/messages/oldest", m.OldestMessages)
	mux.HandleFunc("POST /channels/{channelId}/messages", m.SendMessage)
	mux.HandleFunc("GET /servers/{serverId}/search", m.SearchMessages)
}
