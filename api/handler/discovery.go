package handler

import (
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"time"

	"github.com/aidantiu/DBMS-Larp/api/middleware"
	"github.com/aidantiu/DBMS-Larp/api/store"
	"github.com/jackc/pgx/v5"
)

type referenceItem struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type selectedReference struct {
	id   int64
	name string
}

// Discovery reads reference metadata, not an ablation workload. Both the
// connection and shared registry SQL use the pool regardless of the selected mode.
func (m *Messaging) discoveryConn(w http.ResponseWriter, r *http.Request) (store.DB, func(), selectedReference, bool) {
	user, err := strconv.ParseInt(middleware.UserIDFromContext(r.Context()), 10, 64)
	if err != nil || user <= 0 {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return nil, nil, selectedReference{}, false
	}
	if m.conns == nil || m.queries == nil {
		writeError(w, http.StatusServiceUnavailable, "database not configured")
		return nil, nil, selectedReference{}, false
	}
	t := middleware.TimingFromContext(r.Context())
	started := time.Now()
	db, done, err := m.conns.Conn(r.Context(), "A1")
	t.DBMs += msSince(started)
	if err != nil {
		m.fail(w, err)
		return nil, nil, selectedReference{}, false
	}
	db = timedDB{DB: db, t: t}
	var item selectedReference
	err = m.queries.QueryRow(r.Context(), db, "current_user", "A1", user).Scan(&item.id, &item.name)
	if err != nil {
		done()
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusUnauthorized, "selected user does not exist")
		} else {
			m.fail(w, err)
		}
		return nil, nil, selectedReference{}, false
	}
	return db, done, item, true
}

func discoveryQuery(w http.ResponseWriter, r *http.Request, allowed ...string) (url.Values, bool) {
	values, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid query parameters")
		return nil, false
	}
	for key, entries := range values {
		if !slices.Contains(allowed, key) || len(entries) != 1 || entries[0] == "" {
			writeError(w, http.StatusBadRequest, "invalid query parameter "+key)
			return nil, false
		}
	}
	return values, true
}

func (m *Messaging) currentUser(w http.ResponseWriter, r *http.Request) {
	if _, ok := discoveryQuery(w, r); !ok {
		return
	}
	_, done, item, ok := m.discoveryConn(w, r)
	if !ok {
		return
	}
	defer done()
	writeJSON(w, http.StatusOK, referenceItem{ID: strconv.FormatInt(item.id, 10), Name: item.name})
}

func (m *Messaging) userServers(w http.ResponseWriter, r *http.Request) {
	values, ok := discoveryQuery(w, r, "after", "limit")
	if !ok {
		return
	}
	limit := 50
	if raw := values.Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 50 {
			writeError(w, http.StatusBadRequest, "invalid limit")
			return
		}
		limit = n
	}
	var after any
	if raw := values.Get("after"); raw != "" {
		n, err := strconv.ParseInt(raw, 10, 64)
		if !idPattern.MatchString(raw) || err != nil || n <= 0 {
			writeError(w, http.StatusBadRequest, "invalid after")
			return
		}
		after = n
	}
	db, done, user, ok := m.discoveryConn(w, r)
	if !ok {
		return
	}
	defer done()
	rows, err := m.queries.Query(r.Context(), db, "user_servers", "A1", user.id, after, limit)
	if err != nil {
		m.fail(w, err)
		return
	}
	defer rows.Close()
	servers := make([]referenceItem, 0, limit+1)
	for rows.Next() {
		var id int64
		var server referenceItem
		if err := rows.Scan(&id, &server.Name); err != nil {
			m.fail(w, err)
			return
		}
		server.ID = strconv.FormatInt(id, 10)
		servers = append(servers, server)
	}
	if err := rows.Err(); err != nil {
		m.fail(w, err)
		return
	}
	var next *string
	if len(servers) > limit {
		servers = servers[:limit]
		next = &servers[len(servers)-1].ID
	}
	writeJSON(w, http.StatusOK, struct {
		Servers   []referenceItem `json:"servers"`
		NextAfter *string         `json:"next_after"`
	}{servers, next})
}
