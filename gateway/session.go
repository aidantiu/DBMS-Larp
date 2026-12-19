package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	sessionCookieName = "operator_session"
	csrfHeaderName    = "X-Operator-CSRF"
	defaultSessionTTL = 8 * time.Hour
	// One operator browser needs one session; the bound only stops repeated
	// bootstraps (cleared cookies, private windows) from growing memory.
	maxOperatorSessions = 32
	tokenBytes          = 32
)

// Session IDs and CSRF tokens are base64url (no padding) of 32 random bytes: 43 characters.
var tokenLen = base64.RawURLEncoding.EncodedLen(tokenBytes)

// Causes reported by context.Cause on a session context.
var (
	errSessionRevoked = errors.New("operator session revoked")
	errSessionExpired = errors.New("operator session expired")
)

// trustedBrowser reports whether r is a same-origin browser fetch for the
// configured origin (for example "http://127.0.0.1:3000"). It requires the exact
// configured Host, exactly one Sec-Fetch-Site: same-origin, and an exact Origin
// when one is sent. Forwarded headers are never consulted.
func trustedBrowser(r *http.Request, origin string) bool {
	_, host, ok := strings.Cut(origin, "://")
	if !ok || (!strings.HasPrefix(origin, "http://") && !strings.HasPrefix(origin, "https://")) ||
		host == "" || strings.ContainsAny(host, "/?#@") || r.Host != host {
		return false
	}
	if origins := r.Header.Values("Origin"); len(origins) > 1 || len(origins) == 1 && origins[0] != origin {
		return false
	}
	if site := r.Header.Values("Sec-Fetch-Site"); len(site) != 1 || site[0] != "same-origin" {
		return false
	}
	// Mode and Dest are optional, but when present they must describe a script fetch, not a navigation or subresource.
	if mode := r.Header.Values("Sec-Fetch-Mode"); len(mode) > 1 || len(mode) == 1 && mode[0] != "cors" && mode[0] != "same-origin" {
		return false
	}
	if dest := r.Header.Values("Sec-Fetch-Dest"); len(dest) > 1 || len(dest) == 1 && dest[0] != "empty" {
		return false
	}
	return true
}

type operatorSession struct {
	key     [sha256.Size]byte
	csrf    string
	expires time.Time // carries a monotonic reading; never serialized directly
	ctx     context.Context
	revoke  func()
}

// sessionStore holds operator sessions in memory only; a restart revokes them all.
// Sessions are keyed by the SHA-256 of their cookie value, so the raw ID is never stored.
type sessionStore struct {
	ttl      time.Duration
	mu       sync.RWMutex
	sessions map[[sha256.Size]byte]*operatorSession
	closed   bool
	secure   bool // public HTTPS origin behind a tunnel: always mark the cookie Secure
}

// newSessionStore returns a store whose sessions expire ttl after creation.
// The gateway uses eight hours; a non-positive ttl selects that default.
func newSessionStore(ttl time.Duration) *sessionStore {
	if ttl <= 0 {
		ttl = defaultSessionTTL
	}
	return &sessionStore{ttl: ttl, sessions: make(map[[sha256.Size]byte]*operatorSession)}
}

type sessionResponse struct {
	CSRFToken          string    `json:"csrf_token"`
	ExpiresAt          time.Time `json:"expires_at"`
	ConfiguredAPIModes []string  `json:"configured_api_modes"`
}

// Bootstrap serves GET /session. The caller must have checked trustedBrowser.
// A valid existing session is reused with its CSRF token and original expiry;
// otherwise a new session is issued.
func (s *sessionStore) Bootstrap(w http.ResponseWriter, r *http.Request, modes []string) {
	id, ok := sessionCookie(r)
	if !ok {
		writeFailure(w, r, http.StatusForbidden, "ambiguous operator session cookie")
		return
	}
	sess := s.lookup(id)
	if sess == nil {
		if id, sess = s.create(); sess == nil {
			writeFailure(w, r, http.StatusServiceUnavailable, "operator session capacity unavailable")
			return
		}
		// No Expires/Max-Age: server-side expiry and revocation are authoritative.
		// Loopback HTTP: Secure only under TLS or a public HTTPS origin, or the browser would drop the cookie; HttpOnly and SameSite=Strict always.
		http.SetCookie(w, &http.Cookie{ // #nosec G124
			Name:     sessionCookieName,
			Value:    id,
			Path:     "/",
			HttpOnly: true,
			Secure:   r.TLS != nil || s.secure,
			SameSite: http.SameSiteStrictMode,
		})
	}
	if modes == nil {
		modes = []string{}
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(sessionResponse{CSRFToken: sess.csrf, ExpiresAt: sess.expires.UTC(), ConfiguredAPIModes: modes})
}

// Authenticate requires a valid session cookie and its exact X-Operator-CSRF
// header on every request. On failure it writes 401 (missing, expired or revoked
// session) or 403 (ambiguous cookie, missing, duplicate or wrong CSRF) and
// returns false. The returned context is cancelled on logout, expiry or Close.
func (s *sessionStore) Authenticate(w http.ResponseWriter, r *http.Request) (context.Context, bool) {
	sess := s.authenticate(w, r)
	if sess == nil {
		return nil, false
	}
	return sess.ctx, true
}

// Logout serves DELETE /session: it authenticates like any dynamic request,
// revokes the session (cancelling its streams) and clears the cookie.
func (s *sessionStore) Logout(w http.ResponseWriter, r *http.Request) {
	sess := s.authenticate(w, r)
	if sess == nil {
		return
	}
	s.forget(sess)
	// Loopback HTTP: Secure only under TLS or a public HTTPS origin, or the browser would drop the cookie; HttpOnly and SameSite=Strict always.
	http.SetCookie(w, &http.Cookie{ // #nosec G124
		Name:     sessionCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   r.TLS != nil || s.secure,
		SameSite: http.SameSiteStrictMode,
	})
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

// Close revokes every session and refuses new ones.
func (s *sessionStore) Close() {
	s.mu.Lock()
	s.closed = true
	revoked := make([]*operatorSession, 0, len(s.sessions))
	for _, sess := range s.sessions {
		revoked = append(revoked, sess)
	}
	clear(s.sessions)
	s.mu.Unlock()
	for _, sess := range revoked {
		sess.revoke()
	}
}

func (s *sessionStore) authenticate(w http.ResponseWriter, r *http.Request) *operatorSession {
	id, ok := sessionCookie(r)
	if !ok {
		writeFailure(w, r, http.StatusForbidden, "ambiguous operator session cookie")
		return nil
	}
	if id == "" {
		writeFailure(w, r, http.StatusUnauthorized, "operator session required")
		return nil
	}
	sess := s.lookup(id)
	if sess == nil {
		writeFailure(w, r, http.StatusUnauthorized, "operator session expired or revoked")
		return nil
	}
	if tokens := r.Header.Values(csrfHeaderName); len(tokens) != 1 || !validCSRF(tokens[0], sess.csrf) {
		writeFailure(w, r, http.StatusForbidden, "invalid operator CSRF token")
		return nil
	}
	return sess
}

// sessionCookie returns the single operator_session cookie value ("" when
// absent) and false when the cookie is sent more than once.
func sessionCookie(r *http.Request) (string, bool) {
	switch cookies := r.CookiesNamed(sessionCookieName); len(cookies) {
	case 0:
		return "", true
	case 1:
		return cookies[0].Value, true
	default:
		return "", false
	}
}

func validCSRF(got, want string) bool {
	// The token length is public; only the content comparison must be constant-time.
	return len(got) == len(want) && subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}

func (s *sessionStore) lookup(id string) *operatorSession {
	if len(id) != tokenLen {
		return nil
	}
	key := sha256.Sum256([]byte(id))
	s.mu.RLock()
	sess := s.sessions[key]
	s.mu.RUnlock()
	if sess == nil || sess.ctx.Err() != nil || !time.Now().Before(sess.expires) {
		return nil
	}
	return sess
}

// create never revokes a valid operator to make room for another bootstrap.
// A full or closed store returns no session.
func (s *sessionStore) create() (string, *operatorSession) {
	id := newToken()
	expires := time.Now().Add(s.ttl)
	base, cancel := context.WithCancelCause(context.Background())
	ctx, stop := context.WithDeadlineCause(base, expires, errSessionExpired)
	sess := &operatorSession{
		key:     sha256.Sum256([]byte(id)),
		csrf:    newToken(),
		expires: expires,
		ctx:     ctx,
		revoke:  func() { cancel(errSessionRevoked); stop() },
	}

	s.mu.Lock()
	if s.closed || len(s.sessions) >= maxOperatorSessions {
		s.mu.Unlock()
		sess.revoke()
		return "", nil
	}
	s.sessions[sess.key] = sess
	s.mu.Unlock()

	// Expiry (or any cancellation) drops the entry and releases the context's resources.
	context.AfterFunc(ctx, func() { s.forget(sess) })
	return id, sess
}

func (s *sessionStore) forget(sess *operatorSession) {
	s.mu.Lock()
	if s.sessions[sess.key] == sess {
		delete(s.sessions, sess.key)
	}
	s.mu.Unlock()
	sess.revoke()
}

func newToken() string {
	var b [tokenBytes]byte
	// crypto/rand.Read never returns an error; it aborts the process if the OS source fails.
	_, _ = rand.Read(b[:])
	return base64.RawURLEncoding.EncodeToString(b[:])
}
