package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"html/template"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// sitePin is a shared-PIN gate in front of the whole public demo site (GATEWAY_SITE_PIN). Every page and
// route needs a pass cookie, issued after a correct PIN. Passes are HMACs under a per-process key, so a
// restart signs everyone out. Attempts are limited globally: behind the tunnel every client shares one
// loopback address and forwarded headers are never trusted.
type sitePin struct {
	pin    []byte
	key    [32]byte
	secure bool
	ttl    time.Duration
	mu     sync.Mutex
	window time.Time
	tries  int
}

const (
	sitePassCookie  = "site_pass"
	sitePinAttempts = 10 // per minute, across all clients
	sitePinPath     = "/site-login"
)

func newSitePin(pin string, secure bool) *sitePin {
	p := &sitePin{pin: []byte(pin), secure: secure, ttl: 12 * time.Hour}
	if _, err := rand.Read(p.key[:]); err != nil {
		panic(err) // crypto/rand never fails on supported platforms
	}
	return p
}

func (p *sitePin) sign(expires int64) string {
	mac := hmac.New(sha256.New, p.key[:])
	mac.Write([]byte(strconv.FormatInt(expires, 10)))
	return strconv.FormatInt(expires, 10) + "." + hex.EncodeToString(mac.Sum(nil))
}

func (p *sitePin) allowed(r *http.Request) bool {
	cookie, err := r.Cookie(sitePassCookie)
	if err != nil {
		return false
	}
	stamp, _, ok := strings.Cut(cookie.Value, ".")
	expires, err := strconv.ParseInt(stamp, 10, 64)
	if !ok || err != nil || time.Now().Unix() >= expires {
		return false
	}
	return hmac.Equal([]byte(cookie.Value), []byte(p.sign(expires)))
}

// attempt reports whether another PIN attempt fits in the current one-minute window.
func (p *sitePin) attempt() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	if now := time.Now(); now.Sub(p.window) >= time.Minute {
		p.window, p.tries = now, 0
	}
	p.tries++
	return p.tries <= sitePinAttempts
}

// serve answers a request without a valid pass: the PIN form for pages, 401 for API routes, and the login POST.
func (p *sitePin) serve(w http.ResponseWriter, r *http.Request, origin string, dynamic bool) {
	if r.URL.Path == sitePinPath && r.Method == http.MethodPost {
		p.login(w, r, origin)
		return
	}
	if dynamic {
		writeFailure(w, r, http.StatusUnauthorized, "Enter the site PIN first.")
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeFailure(w, r, http.StatusMethodNotAllowed, "Method not allowed.")
		return
	}
	p.page(w, r.URL.Path, "", http.StatusOK)
}

func (p *sitePin) login(w http.ResponseWriter, r *http.Request, origin string) {
	// A form post is a navigation, so this checks Host (already done), Origin and Fetch-Metadata site only.
	if origins := r.Header.Values("Origin"); len(origins) != 1 || origins[0] != origin ||
		r.Header.Get("Sec-Fetch-Site") != "same-origin" {
		writeFailure(w, r, http.StatusForbidden, "A same-origin browser request is required.")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<10)
	if err := r.ParseForm(); err != nil {
		writeFailure(w, r, http.StatusBadRequest, "Invalid form.")
		return
	}
	next := landingPage(r.PostForm.Get("next"))
	if !p.attempt() {
		p.page(w, next, "Too many attempts. Wait a minute and try again.", http.StatusTooManyRequests)
		return
	}
	if subtle.ConstantTimeCompare([]byte(r.PostForm.Get("pin")), p.pin) != 1 {
		p.page(w, next, "Wrong PIN.", http.StatusUnauthorized)
		return
	}
	expires := time.Now().Add(p.ttl).Unix()
	http.SetCookie(w, &http.Cookie{ // #nosec G124 -- Secure follows the public HTTPS origin, as for the session cookie
		Name: sitePassCookie, Value: p.sign(expires), Path: "/",
		HttpOnly: true, Secure: p.secure, SameSite: http.SameSiteLaxMode,
	})
	http.Redirect(w, r, next, http.StatusSeeOther)
}

var sitePinTemplate = template.Must(template.New("pin").Parse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>DBMS demo</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#2b2d31;color:#f2f3f5;font:16px system-ui,sans-serif}
form{background:#313338;border:1px solid #3f4147;border-radius:12px;padding:28px;width:min(320px,90vw);display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
h1{margin:0;font-size:20px} p{margin:0;color:#b5bac1;font-size:14px} .error{color:#f38b8b}
input{width:100%;font:inherit;font-size:22px;letter-spacing:.3em;text-align:center;padding:10px;border-radius:8px;border:1px solid #4e5058;background:#1e1f22;color:inherit}
button{font:inherit;padding:10px;border:0;border-radius:8px;background:#5865f2;color:#fff;cursor:pointer}
</style></head><body>
<form method="post" action="/site-login">
<h1>DBMS demo</h1><p>Enter the PIN to continue.</p>
{{if .Error}}<p class="error" role="alert">{{.Error}}</p>{{end}}
<input name="pin" type="password" inputmode="numeric" autocomplete="off" autofocus required aria-label="PIN">
<input type="hidden" name="next" value="{{.Next}}">
<button type="submit">Enter</button>
</form></body></html>`))

// landingPage maps the requested page to one of the console's top-level pages, so the redirect after login
// never carries client-supplied text (no open redirect); deep links fall back to their section.
func landingPage(requested string) string {
	for _, page := range []string{"/admin/metrics", "/admin", "/demo", "/app"} {
		if requested == page || strings.HasPrefix(requested, page+"/") {
			return page
		}
	}
	return "/"
}

func (p *sitePin) page(w http.ResponseWriter, next, message string, status int) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	// With the site-wide no-referrer policy, browsers send "Origin: null" on this form's POST and login
	// fails the Origin check. same-origin still sends no referrer off-site.
	w.Header().Set("Referrer-Policy", "same-origin")
	w.WriteHeader(status)
	_ = sitePinTemplate.Execute(w, struct{ Next, Error string }{next, message})
}
