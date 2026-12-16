package middleware

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"time"
)

// HMAC verification and replay protection
var (
	hmacKey       = []byte("K6_RUNNER_HMAC_KEY_PLACEHOLDER") // Replace with env var in production
	usedSignatures = make(map[string]int64)
	signatureTTL   = 10 * time.Minute // 10-minute replay window
)

func verifyHMAC(r *http.Request) error {
	// Extract headers
	timestamp := r.Header.Get("X-Timestamp")
	sigHeader := r.Header.Get("X-Signature")

	if timestamp == "" || sigHeader == "" {
		return &missingHeaderError{"X-Timestamp" or "X-Signature"}
	}

	// Parse timestamp
	t, err := strconv.ParseInt(timestamp, 10, 64)
	if err != nil {
		return &invalidTimestampError{timestamp}
	}

	// Check timestamp freshness
	now := time.Now().Unix()
	if t < now-int64(signatureTTL.Seconds()) {
		return &staleTimestampError{t, now}
	}

	// Read body for HMAC computation
	body, err := io.ReadAll(r.Body)
	if err != nil {
		return err
	}
	r.Body = io.NopCloser(bytes.NewBuffer(body)) // Reset body for downstream handlers

	// Compute expected signature
	mac := hmac.New(sha256.New, hmacKey)
	mac.Write([]byte(timestamp + "\n" + r.Method + "\n" + r.URL.Path + "\n"))
	mac.Write(body)
	expectedSig := hex.EncodeToString(mac.Sum(nil))

	// Extract actual signature (format: sha256=<hex>)
	parts := strings.Split(sigHeader, "=")
	if len(parts) != 2 || parts[0] != "sha256" {
		return &invalidSignatureFormatError{sigHeader}
	}
	actualSig := parts[1]

	if actualSig != expectedSig {
		return &signatureMismatchError{expected: expectedSig, actual: actualSig}
	}

	// Check replay
	if lastUsed, exists := usedSignatures[actualSig]; exists {
		return &replayAttackError{signature: actualSig, lastUsed: lastUsed}
	}
	usedSignatures[actualSig] = now
	return nil
}

// Custom error types for verification failures
type (
	missingHeaderError struct{ header string }
	invalidTimestampError struct{ timestamp string }
	staleTimestampError struct{ requested int64, current int64 }
	invalidSignatureFormatError struct{ sig string }
	signatureMismatchError struct{ expected string, actual string }
	replayAttackError struct{ signature string, lastUsed int64 }
)

func (e *missingHeaderError) Error() string {
	return fmt.Sprintf("missing required header: %s", e.header)
}

// Implement Error() for other error types similarly...
