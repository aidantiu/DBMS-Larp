// Package model defines request and response types for the API.
package model

import "time"

// MessageResponse is a single message in a channel, with author rank info.
// IDs are strings because JavaScript loses precision on int64.
type MessageResponse struct {
	ID        string    `json:"id"`
	ChannelID string    `json:"channel_id"`
	Content   string    `json:"content"`
	CreatedAt time.Time `json:"created_at"`
	Author    Author    `json:"author"`
}

// Author is the message author with their live rank in this server.
type Author struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Rank int    `json:"rank"`
	MMR  int    `json:"mmr"`
}

// ChannelResponse is a channel in a server.
type ChannelResponse struct {
	ID       string  `json:"id"`
	ServerID string  `json:"server_id"`
	Name     string  `json:"name"`
	Category *string `json:"category"` // nullable for uncategorized channels
}

// SendMessageRequest is the body for POST /channels/{channelId}/messages.
type SendMessageRequest struct {
	Content string `json:"content"`
}

// MessagesPage is the response for paginated message lists.
type MessagesPage struct {
	Messages   []MessageResponse `json:"messages"`
	HasMore    bool              `json:"has_more"`
	NextBefore *string           `json:"next_before"` // oldest ID for keyset pagination (A3+), null if no more
	NextPage   *int              `json:"next_page"`   // next OFFSET page (A0-A2), null if no more
}

// ChannelList is the response for GET /servers/{serverId}/channels.
type ChannelList struct {
	Channels []ChannelResponse `json:"channels"`
}

// SearchResult is the response for GET /servers/{serverId}/search.
type SearchResult struct {
	Messages []MessageResponse `json:"messages"`
}
