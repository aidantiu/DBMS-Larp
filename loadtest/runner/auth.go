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

const maxSkew = 300 * time.Second

// sign returns "sha256=<hex>" over timestamp\nMETHOD\npath\nbody.
func sign(key []byte, ts, method, path string, body []byte) string {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(ts + "\n" + method + "\n" + path + "\n"))
	m.Write(body)
	return "sha256=" + hex.EncodeToString(m.Sum(nil))
}

// authenticate verifies the request and returns its body. The body is
// restored so it is not consumed twice.
func authenticate(key []byte, now time.Time, r *http.Request) ([]byte, bool) {
	ts := r.Header.Get("X-Timestamp")
	sec, err := strconv.ParseInt(ts, 10, 64)
	if err != nil {
		return nil, false
	}
	d := now.Sub(time.Unix(sec, 0))
	if d < 0 {
		d = -d
	}
	if d > maxSkew {
		return nil, false
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		return nil, false
	}
	got := strings.TrimSpace(r.Header.Get("X-Signature"))
	want := sign(key, ts, r.Method, r.URL.Path, body)
	if !hmac.Equal([]byte(got), []byte(want)) {
		return nil, false
	}
	return body, true
}
