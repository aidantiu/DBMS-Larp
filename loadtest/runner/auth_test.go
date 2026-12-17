package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// signed returns headers for a request at ts with the given nonce.
func signed(ts int64, nonce, method, path, body string) map[string]string {
	t := strconv.FormatInt(ts, 10)
	return map[string]string{
		"X-Timestamp": t, "X-Nonce": nonce,
		"X-Signature": sign(testKey, t, nonce, method, path, []byte(body)),
	}
}

func (e *fixture) status(t *testing.T, method, path, body string, hdr map[string]string) int {
	t.Helper()
	resp := e.send(t, method, path, body, hdr)
	closeBody(resp)
	return resp.StatusCode
}

const nonceA = "0123456789abcdef0123456789abcdef"

func TestValidRequestAccepted(t *testing.T) {
	e := setup(t)
	h := signed(baseTime.Unix(), nonceA, "GET", "/runs/none", "")
	if got := e.status(t, "GET", "/runs/none", "", h); got != 404 {
		t.Fatalf("got %d, want 404 (authenticated, run unknown)", got)
	}
}

func TestReplayRejectedEvenAfterHandlerError(t *testing.T) {
	e := setup(t)
	// first request is authenticated but fails in the handler with 400.
	h := signed(baseTime.Unix(), nonceA, "POST", "/runs", "not json")
	if got := e.status(t, "POST", "/runs", "not json", h); got != 400 {
		t.Fatalf("first: got %d, want 400", got)
	}
	if got := e.status(t, "POST", "/runs", "not json", h); got != 401 {
		t.Fatalf("replay: got %d, want 401", got)
	}
	// a 404 first response must also burn the nonce
	h = signed(baseTime.Unix(), strings.Repeat("b", 32), "GET", "/runs/x", "")
	if got := e.status(t, "GET", "/runs/x", "", h); got != 404 {
		t.Fatalf("first: got %d, want 404", got)
	}
	if got := e.status(t, "GET", "/runs/x", "", h); got != 401 {
		t.Fatalf("replay: got %d, want 401", got)
	}
}

func TestSameSecondDifferentNoncesSucceed(t *testing.T) {
	e := setup(t)
	for i := range 2 {
		h := signed(baseTime.Unix(), e.nonce(), "GET", "/runs/none", "")
		if got := e.status(t, "GET", "/runs/none", "", h); got != 404 {
			t.Fatalf("request %d: got %d, want 404", i, got)
		}
	}
}

func TestParallelDuplicatesOneWinner(t *testing.T) {
	e := setup(t)
	h := signed(baseTime.Unix(), nonceA, "GET", "/runs/none", "")
	var ok, unauth, other atomic.Int32
	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			switch e.status(t, "GET", "/runs/none", "", h) {
			case 404:
				ok.Add(1)
			case 401:
				unauth.Add(1)
			default:
				other.Add(1)
			}
		}()
	}
	wg.Wait()
	if ok.Load() != 1 || unauth.Load() != 19 || other.Load() != 0 {
		t.Fatalf("accepted=%d rejected=%d other=%d", ok.Load(), unauth.Load(), other.Load())
	}
}

func TestSkewBoundaries(t *testing.T) {
	e := setup(t)
	for _, c := range []struct {
		off  int64
		want int
	}{{-301, 401}, {-300, 404}, {300, 404}, {301, 401}} {
		h := signed(baseTime.Unix()+c.off, e.nonce(), "GET", "/runs/none", "")
		if got := e.status(t, "GET", "/runs/none", "", h); got != c.want {
			t.Errorf("offset %d: got %d, want %d", c.off, got, c.want)
		}
	}
}

func TestMalformedHeadersRejected(t *testing.T) {
	e := setup(t)
	ts := baseTime.Unix()
	good := e.nonce()
	for name, mut := range map[string]func(map[string]string){
		"uppercase nonce": func(h map[string]string) { h["X-Nonce"] = strings.ToUpper(nonceA) },
		"short nonce":     func(h map[string]string) { h["X-Nonce"] = good[:31] },
		"long nonce":      func(h map[string]string) { h["X-Nonce"] = good + "0" },
		"non-hex nonce":   func(h map[string]string) { h["X-Nonce"] = strings.Repeat("g", 32) },
		"no nonce":        func(h map[string]string) { delete(h, "X-Nonce") },
		"signed other nonce": func(h map[string]string) {
			h["X-Nonce"] = strings.Repeat("c", 32)
		},
		"uppercase sig": func(h map[string]string) { h["X-Signature"] = strings.ToUpper(h["X-Signature"]) },
		"no prefix":     func(h map[string]string) { h["X-Signature"] = strings.TrimPrefix(h["X-Signature"], "sha256=") },
		"plus ts":       func(h map[string]string) { h["X-Timestamp"] = "+" + h["X-Timestamp"] },
	} {
		h := signed(ts, good, "GET", "/runs/none", "")
		mut(h)
		if got := e.status(t, "GET", "/runs/none", "", h); got != 401 {
			t.Errorf("%s: got %d, want 401", name, got)
		}
	}
	// none of the rejections above may have consumed the good nonce
	h := signed(ts, good, "GET", "/runs/none", "")
	if got := e.status(t, "GET", "/runs/none", "", h); got != 404 {
		t.Errorf("valid request after rejects: got %d, want 404", got)
	}
}

func TestOldFormatRejected(t *testing.T) {
	e := setup(t)
	ts := strconv.FormatInt(baseTime.Unix(), 10)
	// legacy signature: timestamp\nMETHOD\npath\nbody, no nonce header
	legacy := signLegacy(testKey, ts, "GET", "/runs/none", nil)
	if got := e.status(t, "GET", "/runs/none", "", map[string]string{"X-Timestamp": ts, "X-Signature": legacy}); got != 401 {
		t.Errorf("legacy without nonce: got %d, want 401", got)
	}
	// legacy signature with a nonce header attached must not verify either
	if got := e.status(t, "GET", "/runs/none", "", map[string]string{"X-Timestamp": ts, "X-Nonce": nonceA, "X-Signature": legacy}); got != 401 {
		t.Errorf("legacy signature with nonce: got %d, want 401", got)
	}
}

func TestOversizedBodyRejected(t *testing.T) {
	e := setup(t)
	body := strings.Repeat("a", maxBodyBytes+1)
	h := signed(baseTime.Unix(), nonceA, "POST", "/runs", body)
	if got := e.status(t, "POST", "/runs", body, h); got != 413 {
		t.Fatalf("got %d, want 413", got)
	}
	// rejected before the replay cache: the nonce stays unused
	if n := len(e.s.nonces.m); n != 0 {
		t.Fatalf("cache holds %d entries after oversized body", n)
	}
	// exactly 1 MiB is still accepted by auth (then rejected as invalid JSON)
	body = strings.Repeat(" ", maxBodyBytes)
	h = signed(baseTime.Unix(), nonceA, "POST", "/runs", body)
	if got := e.status(t, "POST", "/runs", body, h); got != 400 {
		t.Fatalf("1 MiB body: got %d, want 400", got)
	}
}

func TestBadSignatureDoesNotReserveNonce(t *testing.T) {
	e := setup(t)
	h := signed(baseTime.Unix(), nonceA, "GET", "/runs/none", "")
	bad := map[string]string{"X-Timestamp": h["X-Timestamp"], "X-Nonce": nonceA, "X-Signature": "sha256=" + strings.Repeat("0", 64)}
	if got := e.status(t, "GET", "/runs/none", "", bad); got != 401 {
		t.Fatalf("got %d", got)
	}
	if got := e.status(t, "GET", "/runs/none", "", h); got != 404 {
		t.Fatalf("legit request after forged one: got %d, want 404", got)
	}
}

func TestNonceCacheFullAndReclaim(t *testing.T) {
	e := setup(t)
	e.s.nonces = newNonceCache(3)
	get := func() int {
		return e.status(t, "GET", "/runs/none", "", signed(e.clock.now().Unix(), e.nonce(), "GET", "/runs/none", ""))
	}
	for i := range 3 {
		if got := get(); got != 404 {
			t.Fatalf("fill %d: got %d", i, got)
		}
	}
	if got := get(); got != 503 {
		t.Fatalf("full cache: got %d, want 503", got)
	}
	// still-valid entries are never evicted: the first nonce stays replay-protected
	first := signed(baseTime.Unix(), fmt.Sprintf("%032x", 1), "GET", "/runs/none", "")
	if got := e.status(t, "GET", "/runs/none", "", first); got != 401 {
		t.Fatalf("replay while full: got %d, want 401", got)
	}
	// accepted entries live for 10 min even though ts+300s passes sooner
	e.clock.advance(nonceRetention - time.Second)
	if got := get(); got != 503 {
		t.Fatalf("entries inside retention: got %d, want 503", got)
	}
	e.clock.advance(2 * time.Second)
	if got := get(); got != 404 {
		t.Fatalf("after expiry: got %d, want 404", got)
	}
	if n := len(e.s.nonces.m); n != 1 {
		t.Fatalf("expired entries not reclaimed: %d held", n)
	}
	// expired nonce cannot be replayed: its timestamp is out of window
	if got := e.status(t, "GET", "/runs/none", "", first); got != 401 {
		t.Fatalf("stale replay: got %d, want 401", got)
	}
}

func TestFutureTimestampNonceRetainedUntilWindowEnds(t *testing.T) {
	c := newNonceCache(10)
	now := baseTime
	ts := now.Add(maxSkew) // valid, but ts+300s is 600s out
	if c.reserve(nonceA, ts, now) != authOK {
		t.Fatal("first reserve failed")
	}
	// at accept+10m the timestamp is still 600s from window end
	if got := c.reserve(nonceA, ts, now.Add(nonceRetention)); got != authUnauthorized {
		t.Fatalf("got %d, want replay rejection while ts window open", got)
	}
	if got := c.reserve(nonceA, ts, ts.Add(maxSkew+time.Second)); got != authOK {
		t.Fatalf("got %d, want reuse allowed after both conditions elapsed", got)
	}
}

// signLegacy is the retired two-header format, kept only to prove rejection.
func signLegacy(key []byte, ts, method, path string, body []byte) string {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(ts + "\n" + method + "\n" + path + "\n"))
	m.Write(body)
	return "sha256=" + hex.EncodeToString(m.Sum(nil))
}
