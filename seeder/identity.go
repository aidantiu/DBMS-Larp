package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"unicode/utf8"
)

func sourceDisplayName(name string) string {
	if utf8.RuneCountInString(name) <= 64 {
		return name
	}
	sum := sha256.Sum256([]byte(name))
	return string([]rune(name)[:55]) + "_" + hex.EncodeToString(sum[:4])
}
func leaguepediaPages(paths []string) (map[string]string, error) {
	aliases := map[string]string{}
	for _, path := range paths {
		b, err := os.ReadFile(path)
		if err != nil {
			return nil, err
		}
		var doc struct {
			Error json.RawMessage `json:"error"`
			Rows  []struct {
				Title map[string]string `json:"title"`
			} `json:"cargoquery"`
		}
		if err = json.Unmarshal(b, &doc); err != nil {
			return nil, err
		}
		if len(doc.Error) > 0 {
			return nil, fmt.Errorf("Leaguepedia snapshot contains an API error: %s", path)
		}
		n := 0
		for _, r := range doc.Rows {
			page, handle := r.Title["OverviewPage"], r.Title["ID"]
			if page == "" || handle == "" {
				continue
			}
			n++
			key := strings.ToLower(handle)
			if old, ok := aliases[key]; !ok {
				aliases[key] = page
			} else if old != page {
				aliases[key] = ""
			}
		}
		if n == 0 {
			return nil, fmt.Errorf("no player/page identities in %s", path)
		}
	}
	return aliases, nil
}
