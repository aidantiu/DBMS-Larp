package main

import (
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"time"
)

var datasetTables = []string{"users", "servers", "server_members", "channels", "messages", "matches", "match_players", "player_ratings", "messages_raw", "player_stats_raw", "matches_raw"}

type sourceEntry struct {
	File         string `json:"file"`
	Source       string `json:"source"`
	URL          string `json:"url"`
	RegisteredAt string `json:"registered_at_utc"`
	SHA256       string `json:"sha256"`
	Bytes        int64  `json:"bytes"`
	License      string `json:"license_note"`
}
type sourceManifest struct {
	Version int           `json:"version"`
	Sources []sourceEntry `json:"sources"`
}
type tableEvidence struct {
	Rows   int64  `json:"rows"`
	SHA256 string `json:"sha256"`
}
type datasetEvidence struct {
	Version           int                      `json:"version"`
	Kind              string                   `json:"kind"`
	Tables            map[string]tableEvidence `json:"tables"`
	Sources           []sourceEntry            `json:"sources,omitempty"`
	RealGames         int                      `json:"real_games"`
	SyntheticGames    int64                    `json:"synthetic_games"`
	RealUsers         int                      `json:"real_users"`
	RealServers       int                      `json:"real_servers"`
	GeneratedMessages int64                    `json:"generated_messages"`
	Audit             *importAudit             `json:"import_audit,omitempty"`
}

func pipelineCommand(command string, args []string) error {
	switch command {
	case "load":
		fs := flag.NewFlagSet(command, flag.ContinueOnError)
		dir := fs.String("dir", "", "verified CSV dataset to load into an empty bootstrapped A0 database")
		target := fs.String("target", "both", "both schemas are required")
		if err := fs.Parse(args); err != nil {
			return err
		}
		if *dir == "" || *target != "both" {
			return errors.New("load requires --dir and --target both")
		}
		return loadDataset(*dir)
	case "redis-sync":
		fs := flag.NewFlagSet(command, flag.ContinueOnError)
		quiescent := fs.Bool("quiescent", false, "confirm API/rating writers are stopped for the rebuild")
		if err := fs.Parse(args); err != nil {
			return err
		}
		if !*quiescent {
			return errors.New("redis-sync requires --quiescent; stop rating writers first")
		}
		return redisSync()
	case "snapshot":
		fs := flag.NewFlagSet(command, flag.ContinueOnError)
		file := fs.String("file", "", "existing cached source file")
		source := fs.String("source", "", "oracles_elixir or leaguepedia")
		url := fs.String("url", "", "official public source URL")
		license := fs.String("license-note", "", "source terms/attribution note")
		if err := fs.Parse(args); err != nil {
			return err
		}
		if *file == "" || (*source != "oracles_elixir" && *source != "leaguepedia") || *url == "" || *license == "" {
			return errors.New("snapshot requires --file, --source, --url and --license-note")
		}
		return registerSource(*file, *source, *url, *license)
	case "import":
		fs := flag.NewFlagSet(command, flag.ContinueOnError)
		raw := fs.String("raw-dir", "data/raw", "cached sources and MANIFEST.json; never fetched during import")
		out := fs.String("out", "", "new output directory")
		seed := fs.Uint64("seed", 42, "deterministic reference-sample selection")
		if err := fs.Parse(args); err != nil {
			return err
		}
		if *out == "" {
			return errors.New("import requires --out")
		}
		return importSources(*raw, *out, *seed)
	case "verify":
		fs := flag.NewFlagSet(command, flag.ContinueOnError)
		dir := fs.String("dir", "", "dataset directory")
		if err := fs.Parse(args); err != nil {
			return err
		}
		if *dir == "" {
			return errors.New("verify requires --dir")
		}
		e, err := verifyDataset(*dir)
		if err != nil {
			return err
		}
		return printJSON(e)
	case "compose":
		fs := flag.NewFlagSet(command, flag.ContinueOnError)
		real := fs.String("real-dir", "", "verified real import directory")
		out := fs.String("out", "", "new combined output directory")
		seed := fs.Uint64("seed", 42, "synthetic RNG seed")
		scale := fs.Float64("scale", 1, "target volume multiplier")
		if err := fs.Parse(args); err != nil {
			return err
		}
		if *real == "" || *out == "" {
			return errors.New("compose requires --real-dir and --out")
		}
		return composeDataset(*real, *out, *seed, *scale)
	default:
		return fmt.Errorf("unknown command %q; use gen, snapshot, import, verify, compose, load or redis-sync", command)
	}
}

func printJSON(value any) error { return json.NewEncoder(os.Stdout).Encode(value) }
func saveJSON(path string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, append(data, '\n'), 0o600)
}
func fileHash(path string) (string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer func() { _ = f.Close() }()
	h := sha256.New()
	n, err := io.Copy(h, f)
	return hex.EncodeToString(h.Sum(nil)), n, err
}
func registerSource(path, source, url, license string) error {
	checksum, size, err := fileHash(path)
	if err != nil {
		return err
	}
	manifestPath := filepath.Join(filepath.Dir(path), "MANIFEST.json")
	m := sourceManifest{Version: 1}
	if b, e := os.ReadFile(manifestPath); e == nil {
		if err = json.Unmarshal(b, &m); err != nil {
			return err
		}
	} else if !os.IsNotExist(e) {
		return e
	}
	if m.Version != 1 {
		return errors.New("unsupported source manifest version")
	}
	for _, entry := range m.Sources {
		if entry.File == filepath.Base(path) {
			if entry.SHA256 == checksum && entry.Source == source && entry.URL == url && entry.License == license {
				return printJSON(entry)
			}
			return errors.New("source filename already registered with different provenance/hash; use a new snapshot filename")
		}
	}
	entry := sourceEntry{filepath.Base(path), source, url, time.Now().UTC().Format(time.RFC3339), checksum, size, license}
	m.Sources = append(m.Sources, entry)
	sort.Slice(m.Sources, func(i, j int) bool { return m.Sources[i].File < m.Sources[j].File })
	if err = saveJSON(manifestPath, m); err != nil {
		return err
	}
	return printJSON(entry)
}
func readSources(dir string) ([]sourceEntry, error) {
	b, err := os.ReadFile(filepath.Join(dir, "MANIFEST.json"))
	if err != nil {
		return nil, err
	}
	var m sourceManifest
	if err = json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	if m.Version != 1 {
		return nil, errors.New("unsupported source manifest version")
	}
	seen := map[string]bool{}
	for _, entry := range m.Sources {
		if entry.File != filepath.Base(entry.File) || entry.File == "." || seen[entry.File] || entry.URL == "" || entry.License == "" || (entry.Source != "oracles_elixir" && entry.Source != "leaguepedia") {
			return nil, errors.New("unsafe/duplicate/incomplete source manifest entry")
		}
		seen[entry.File] = true
		sum, size, e := fileHash(filepath.Join(dir, entry.File))
		if e != nil {
			return nil, e
		}
		if sum != entry.SHA256 || size != entry.Bytes {
			return nil, fmt.Errorf("source checksum mismatch: %s", entry.File)
		}
	}
	return m.Sources, nil
}
func freshDirectory(dir string) error {
	if dir == "" {
		return errors.New("output directory required")
	}
	if _, err := os.Stat(dir); err == nil {
		return errors.New("output already exists; choose a fresh directory (no implicit reset)")
	} else if !os.IsNotExist(err) {
		return err
	}
	return os.MkdirAll(dir, 0o700)
}
func csvEvidence(dir string) (map[string]tableEvidence, error) {
	result := map[string]tableEvidence{}
	for _, name := range datasetTables {
		path := filepath.Join(dir, name+".csv")
		sum, _, err := fileHash(path)
		if err != nil {
			return nil, err
		}
		f, err := os.Open(path)
		if err != nil {
			return nil, err
		}
		r := csv.NewReader(f)
		r.ReuseRecord = true
		var rows int64
		for {
			_, e := r.Read()
			if e == io.EOF {
				break
			}
			if e != nil {
				_ = f.Close()
				return nil, fmt.Errorf("%s: %w", name, e)
			}
			rows++
		}
		_ = f.Close()
		result[name] = tableEvidence{rows, sum}
	}
	return result, nil
}
func verifyDataset(dir string) (datasetEvidence, error) {
	var e datasetEvidence
	b, err := os.ReadFile(filepath.Join(dir, "DATASET.json"))
	if err != nil {
		return e, err
	}
	if err = json.Unmarshal(b, &e); err != nil {
		return e, err
	}
	if e.Version != 1 {
		return e, errors.New("unsupported dataset manifest version")
	}
	actual, err := csvEvidence(dir)
	if err != nil {
		return e, err
	}
	for _, name := range datasetTables {
		if actual[name] != e.Tables[name] {
			return e, fmt.Errorf("dataset count/checksum mismatch: %s", name)
		}
	}
	return e, nil
}
