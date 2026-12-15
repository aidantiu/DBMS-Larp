package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	maxSkew     = 300 * time.Second
	replayRetent = 10 * time.Minute // per ADR-0026 planned protection window
)

var (
	replayMu     sync.Mutex
	replayEntries = make(map[string]time.Time) // "ts|sig" -> expiration time
)

// sign returns "sha256=<hex>" over timestamp\nMETHOD\npath\nbody.
func sign(key []byte, ts, method, path string, body []byte) string {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(ts + "\n" + method + "\n" + path + "\n"))
	m.Write(body)
	return "sha256=" + hex.EncodeToString(m.Sum(nil))
}

// authenticate verifies the request and returns its body. The body is
// restored so it is not consumed twice. It also checks replay protection:
// signatures seen within the last 10 minutes are rejected.
func authenticate(key []byte, now time.Time, r *http.Request) ([]byte, bool) {
	tsStr := r.Header.Get("X-Timestamp")
	sec, err := strconv.ParseInt(tsStr, 10, 64)
	if err != nil {
		return nil, false
	}
	ts := time.Unix(sec, 0)

	// skew check
	d := now.Sub(ts)
	if d < 0 {
		d = -d
	}
	if d > maxSkew {
		return nil, false
	}

	// replay protection: reject if we've seen this (timestamp, signature) pair within retention window
	sig := strings.TrimSpace(r.Header.Get("X-Signature"))
	keyStr := tsStr + "|" + sig
	replayMu.Lock()
	expireAt, alreadySeen := replayEntries[keyStr]
	replayMu.Unlock()
	if alreadySeen && time.Now().Before(expireAt) {
		// replay attack detected
		return nil, false
	}

	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		return nil, false
	}
	want := sign(key, tsStr, r.Method, r.URL.Path, body)
	if !hmac.Equal([]byte(sig), []byte(want)) {
		return nil, false
	}

	// record this signature for replay protection (10-min retention)
	replayMu.Lock()
	replayEntries[keyStr] = time.Now().Add(replayRetent)
	// evict old entries to keep map bounded
	if len(replayEntries) > 5000 {
		now := time.Now()
		for k, v := range replayEntries {
			if now.After(v) {
				delete(replayEntries, k)
			}
		}
	}
	replayMu.Unlock()

	return body, true
}
