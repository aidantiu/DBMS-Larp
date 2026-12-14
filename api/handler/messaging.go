// Package handler implements HTTP handlers for the messaging API.
// These are stubs returning mock data until the database schema lands.
package handler

import (
	"encoding/json"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/aidantiu/DBMS-Larp/api/model"
)

// Messaging holds dependencies for messaging handlers.
// TODO: Add db pool, rank service, snowflake generator when available.
type Messaging struct {
	// db *pgxpool.Pool           // TODO: from Xian's skeleton
	// ranks RankService          // TODO: from Daniel
	// snowflake *snowflake.Node  // TODO: from Xian
}

// NewMessaging creates a new Messaging handler.
func NewMessaging() *Messaging {
	return &Messaging{}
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

// ListChannels handles GET /servers/{serverId}/channels
// Returns channels grouped by category for the given server.
func (m *Messaging) ListChannels(w http.ResponseWriter, r *http.Request) {
	serverID := r.PathValue("serverId")
	if serverID == "" {
		writeError(w, http.StatusBadRequest, "missing serverId")
		return
	}

	log.Printf("ListChannels: serverId=%s", serverID)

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
// Query params: before (cursor), limit (default 50)
// Mode 1 uses: page (OFFSET-based, legacy)
func (m *Messaging) ListMessages(w http.ResponseWriter, r *http.Request) {
	channelID := r.PathValue("channelId")
	if channelID == "" {
		writeError(w, http.StatusBadRequest, "missing channelId")
		return
	}

	// Parse query params
	before := r.URL.Query().Get("before") // keyset cursor (message ID)
	limitStr := r.URL.Query().Get("limit")
	limit := 50
	if limitStr != "" {
		if l, err := strconv.Atoi(limitStr); err == nil && l > 0 && l <= 100 {
			limit = l
		}
	}

	// Mode 1 uses OFFSET pagination (legacy)
	page := r.URL.Query().Get("page")

	log.Printf("ListMessages: channelId=%s, before=%s, limit=%d, page=%s", channelID, before, limit, page)

	// TODO: Replace with real query based on mode:
	// Mode 1 (A0): SELECT ... FROM messages_raw WHERE channel_name = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3
	// Mode 2/3 (A6+): SELECT ... FROM messages WHERE channel_id = $1 AND id < $2 ORDER BY id DESC LIMIT $3

	// TODO: Call RankService.RanksFor(ctx, serverID, authorIDs) for rank badges

	now := time.Now()
	oldestID := "1789234567890123452"
	nextPage := 2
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
		HasMore:    true,
		NextBefore: &oldestID, // keyset cursor for A3+
		NextPage:   &nextPage, // OFFSET page for A0-A2
	}

	writeJSON(w, http.StatusOK, mockMessages)
}

// OldestMessages handles GET /channels/{channelId}/messages/oldest
// Returns the oldest 50 messages in the channel (for "Jump to Oldest" button).
func (m *Messaging) OldestMessages(w http.ResponseWriter, r *http.Request) {
	channelID := r.PathValue("channelId")
	if channelID == "" {
		writeError(w, http.StatusBadRequest, "missing channelId")
		return
	}

	log.Printf("OldestMessages: channelId=%s", channelID)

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
	channelID := r.PathValue("channelId")
	if channelID == "" {
		writeError(w, http.StatusBadRequest, "missing channelId")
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

	// TODO: Get user ID from X-User-Id header (Xian's identity middleware)
	userID := r.Header.Get("X-User-Id")
	if userID == "" {
		userID = "1789000000000000001" // mock user for testing
	}

	log.Printf("SendMessage: channelId=%s, userId=%s, content=%q", channelID, userID, req.Content)

	// TODO: Generate Snowflake ID using Xian's generator
	// TODO: Mode 1 (A0): autocommit INSERT
	// TODO: Mode 2 (A10+): micro-batch writer

	// Return the created message with mock data
	mockMessage := model.MessageResponse{
		ID:        "1789234567890999999", // TODO: real Snowflake ID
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
// Query params: q (search text), limit (default 25)
func (m *Messaging) SearchMessages(w http.ResponseWriter, r *http.Request) {
	serverID := r.PathValue("serverId")
	if serverID == "" {
		writeError(w, http.StatusBadRequest, "missing serverId")
		return
	}

	query := r.URL.Query().Get("q")
	if query == "" {
		writeError(w, http.StatusBadRequest, "q parameter is required")
		return
	}

	limitStr := r.URL.Query().Get("limit")
	limit := 25
	if limitStr != "" {
		if l, err := strconv.Atoi(limitStr); err == nil && l > 0 && l <= 100 {
			limit = l
		}
	}

	log.Printf("SearchMessages: serverId=%s, q=%q, limit=%d", serverID, query, limit)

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

	writeJSON(w, http.StatusOK, mockResults)
}

// RegisterRoutes registers all messaging routes on the given mux.
// TODO: Call this from main.go once Xian's skeleton lands.
func (m *Messaging) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /servers/{serverId}/channels", m.ListChannels)
	mux.HandleFunc("GET /channels/{channelId}/messages", m.ListMessages)
	mux.HandleFunc("GET /channels/{channelId}/messages/oldest", m.OldestMessages)
	mux.HandleFunc("POST /channels/{channelId}/messages", m.SendMessage)
	mux.HandleFunc("GET /servers/{serverId}/search", m.SearchMessages)
}
