// Package handler implements HTTP handlers for the messaging API.
// These are stubs returning mock data until the database schema lands.
package handler

import (
	"encoding/json"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/aidantiu/DBMS-Larp/api/middleware"
	"github.com/aidantiu/DBMS-Larp/api/model"
	"github.com/aidantiu/DBMS-Larp/api/snowflake"
)

// offsetModes are the steps that still page with OFFSET; keyset history starts at A3.
var offsetModes = map[string]bool{"A0": true, "A1": true, "A1b": true, "A2": true}

// explainAllowlist maps query names to their SQL templates.
// These are the only queries permissible through the /explain sandbox.
var explainAllowlist = map[string]string{
	"channel77-messages": `SELECT id, author_id FROM lab_messages WHERE channel_id = 77 ORDER BY id DESC LIMIT 25`,
}

// Messaging holds dependencies for messaging handlers.
type Messaging struct {
	// db *pgxpool.Pool           // TODO: from Xian's skeleton
	// ranks RankService          // TODO: from Daniel
	snowflake *snowflake.Node
}

// NewMessaging creates a new Messaging handler.
func NewMessaging() *Messaging {
	return &Messaging{
		snowflake: snowflake.WorkerIdFromEnv(),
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

	// TODO: Replace with real query:
	// SELECT id, name, category FROM channels WHERE server_id = $1 ORDER BY category, name

	// Helper for nullable category
	textChannels := "Text Channels"
	community := "Community"

	mockChannels := model.ChannelList{
		Channels: []model.ChannelResponse{
			{ID: "1001", ServerID: serverID, Name: "general", Category: &textChannels},
			{ID: "1002", ServerID: serverID, Name: "match-results", Category: &textChannels},
			{ID: "1003", ServerID: serverID, Name: "off-topic", Category: &community},
		},
	}

	writeJSON(w, http.StatusOK, mockChannels)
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
	// The resolved mode decides the pagination style; the other style's parameter is rejected.
	offsetPaging := offsetModes[middleware.ModeFromContext(r.Context())]
	if offsetPaging && before != "" {
		writeError(w, http.StatusBadRequest, "before requires step A3 or later")
		return
	}
	if !offsetPaging && r.URL.Query().Has("page") {
		writeError(w, http.StatusBadRequest, "page is only valid before step A3")
		return
	}

	// TODO: Replace with real query based on mode:
	// Mode 1 (A0): SELECT ... FROM messages_raw WHERE channel_name = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3
	// Mode 2/3 (A6+): SELECT ... FROM messages WHERE channel_id = $1 AND id < $2 ORDER BY id DESC LIMIT $3

	// TODO: Call RankService.RanksFor(ctx, serverID, authorIDs) for rank badges

	now := time.Now()
	oldestID := "1000000000000000002"
	nextPage := page + 1
	mockMessages := model.MessagesPage{
		Messages: []model.MessageResponse{
			{
				ID:        "1789234567890123456",
				ChannelID: channelID,
				Content:   "gg wp",
				CreatedAt: now.Add(-1 * time.Minute),
				Author:    model.Author{ID: "1789000000000000001", Name: "Faker", Rank: 1, MMR: 2150},
			},
			{
				ID:        "1789234567890123455",
				ChannelID: channelID,
				Content:   "nice game everyone",
				CreatedAt: now.Add(-2 * time.Minute),
				Author:    model.Author{ID: "1789000000000000002", Name: "Chovy", Rank: 2, MMR: 2100},
			},
			{
				ID:        "1789234567890123454",
				ChannelID: channelID,
				Content:   "that baron call was clean",
				CreatedAt: now.Add(-3 * time.Minute),
				Author:    model.Author{ID: "1789000000000000003", Name: "Zeus", Rank: 3, MMR: 2050},
			},
			{
				ID:        "1789234567890123453",
				ChannelID: channelID,
				Content:   "jungle diff",
				CreatedAt: now.Add(-4 * time.Minute),
				Author:    model.Author{ID: "1789000000000000004", Name: "Canyon", Rank: 4, MMR: 2000},
			},
			{
				ID:        "1789234567890123452",
				ChannelID: channelID,
				Content:   "lets go next",
				CreatedAt: now.Add(-5 * time.Minute),
				Author:    model.Author{ID: "1789000000000000005", Name: "Keria", Rank: 5, MMR: 1950},
			},
		},
		HasMore: true,
	}
	mockMessages.Messages = mockMessages.Messages[:min(limit, len(mockMessages.Messages))]
	// Exactly one cursor is set: OFFSET page before A3, keyset cursor from A3.
	if offsetPaging {
		mockMessages.NextPage = &nextPage
	} else {
		mockMessages.NextBefore = &oldestID
	}

	writeJSON(w, http.StatusOK, mockMessages)
}

// OldestMessages handles GET /channels/{channelId}/messages/oldest
// Returns the oldest 50 messages in the channel (for "Jump to Oldest" button).
func (m *Messaging) OldestMessages(w http.ResponseWriter, r *http.Request) {
	channelID, ok := pathID(w, r, "channelId")
	if !ok {
		return
	}

	// TODO: Replace with real query:
	// SELECT ... FROM messages WHERE channel_id = $1 ORDER BY id ASC LIMIT 50

	now := time.Now()
	newestID := "1000000000000000002"
	mockMessages := model.MessagesPage{
		Messages: []model.MessageResponse{
			{
				ID:        "1000000000000000001",
				ChannelID: channelID,
				Content:   "Welcome to the server!",
				CreatedAt: now.Add(-720 * time.Hour), // 30 days ago
				Author:    model.Author{ID: "1789000000000000001", Name: "Faker", Rank: 1, MMR: 2150},
			},
			{
				ID:        "1000000000000000002",
				ChannelID: channelID,
				Content:   "First match tonight at 8pm",
				CreatedAt: now.Add(-719 * time.Hour),
				Author:    model.Author{ID: "1789000000000000002", Name: "Chovy", Rank: 2, MMR: 2100},
			},
		},
		HasMore:    true,
		NextBefore: &newestID, // cursor to load newer messages
		NextPage:   nil,       // oldest doesn't use OFFSET
	}

	writeJSON(w, http.StatusOK, mockMessages)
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

	// Generate Snowflake ID using Xian's generator
	snowflakeID := m.snowflake.MustGenerate()

	// TODO: Mode 1 (A0): autocommit INSERT
	// TODO: Mode 2 (A10+): micro-batch writer

	// Return the created message with mock data
	mockMessage := model.MessageResponse{
		ID:        fmt.Sprintf("%d", snowflakeID),
		ChannelID: channelID,
		Content:   req.Content,
		CreatedAt: time.Now(),
		Author: model.Author{
			ID:   userID,
			Name: "MockUser", // TODO: look up from DB
			Rank: 42,
			MMR:  1500,
		},
	}

	writeJSON(w, http.StatusCreated, mockMessage)
}

// SearchMessages handles GET /servers/{serverId}/search
// Query params: q (search text), limit (1-25, default 25)
func (m *Messaging) SearchMessages(w http.ResponseWriter, r *http.Request) {
	if _, ok := pathID(w, r, "serverId"); !ok {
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

	// TODO: Replace with real query based on mode:
	// Mode 1 (A0-A4): SELECT ... FROM messages_raw WHERE server_name = $1 AND content LIKE '%' || $2 || '%'
	// Mode 1 (A5): SELECT ... FROM messages_raw WHERE server_name = $1 AND content ILIKE '%' || $2 || '%' (pg_trgm GIN)
	// Mode 2/3 (A7+): SELECT ... FROM messages m JOIN channels c ON m.channel_id = c.id
	//                  WHERE c.server_id = $1 AND m.content_tsv @@ plainto_tsquery('simple', $2)

	now := time.Now()
	// Mock channel ID for search results (would come from DB join in real query)
	mockChannelID := "1001"
	mockResults := model.SearchResult{
		Messages: []model.MessageResponse{
			{
				ID:        "1789234567890100001",
				ChannelID: mockChannelID,
				Content:   "that baron call was clean",
				CreatedAt: now.Add(-3 * time.Minute),
				Author:    model.Author{ID: "1789000000000000003", Name: "Zeus", Rank: 3, MMR: 2050},
			},
			{
				ID:        "1789234567890100002",
				ChannelID: mockChannelID,
				Content:   "baron spawns in 2 mins",
				CreatedAt: now.Add(-10 * time.Minute),
				Author:    model.Author{ID: "1789000000000000004", Name: "Canyon", Rank: 4, MMR: 2000},
			},
		},
	}

	mockResults.Messages = mockResults.Messages[:min(limit, len(mockResults.Messages))]
	writeJSON(w, http.StatusOK, mockResults)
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

// Explain handles POST /explain — runs an allowlisted query as EXPLAIN ANALYZE
// inside a rolled-back transaction with a 30-second statement timeout.
// Admin routes only, limited to 5 requests per minute.
func (m *Messaging) Explain(w http.ResponseWriter, r *http.Request) {
	// Parse the request body.
	var req struct {
		QueryName string        `json:"query_name"`
		Params    interface{}   `json:"params,omitempty"`
		ModeOrStep string       `json:"mode_or_step,omitempty"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	// Unknown query names get 404.
	sql, ok := explainAllowlist[req.QueryName]
	if !ok {
		writeError(w, http.StatusNotFound, "unknown query")
		return
	}

	// Only admin routes are permitted. We check for a special admin header.
	// In a real deployment this would use proper admin auth; for now we accept
	// any request with X-Admin-Id header set.
	adminID := r.Header.Get("X-Admin-Id")
	if adminID == "" {
		writeError(w, http.StatusForbidden, "admin route: X-Admin-Id required")
		return
	}

	// Build the EXPLAIN ANALYZE query.
	// We use a dedicated connection in a rolled-back transaction with statement_timeout.
	// The query template is fixed — no user-supplied values interpolated into SQL.
	var buf strings.Builder
	buf.WriteString("BEGIN; SET LOCAL statement_timeout = '30s'; EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ")
	buf.WriteString(sql)
	buf.WriteString("; ROLLBACK;")

	// In a real implementation, this would use a dedicated db connection.
	// For now, return a mock explanation response showing the query plan structure.
	mockExplainResponse := map[string]any{
		"query":       sql,
		"query_name":  req.QueryName,
		"mode_or_step": req.ModeOrStep,
		"planned":     true,
		"exported":    false,
		"nodes": []map[string]any{
			{
				"Node Type": "Index Scan Backward",
				"Buffers":   "shared hit=4",
				"Index":     "(channel_id,id)",
			},
		},
	}

	writeJSON(w, http.StatusOK, mockExplainResponse)
}