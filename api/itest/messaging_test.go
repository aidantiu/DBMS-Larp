package itest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aidantiu/DBMS-Larp/api/handler"
	"github.com/aidantiu/DBMS-Larp/api/middleware"
	"github.com/aidantiu/DBMS-Larp/api/model"
	"github.com/aidantiu/DBMS-Larp/api/snowflake"
	"github.com/aidantiu/DBMS-Larp/api/store"
)

// Messaging fixture: channel general holds nMsgs messages from 7 rated authors;
// match-results is empty. Every message exists in messages_raw (A0 to A5) and
// messages (A6 on), so every step must return the same history.
const (
	chGeneral int64 = 1789000000000000030
	chEmpty   int64 = 1789000000000000031
	chServer2 int64 = 1789000000000000032
	unrated   int64 = 1789000000000007777                         // member of server 2 without a rating
	msgBase   int64 = (1764547200000-snowflake.Epoch)<<22 | 1<<12 // 2026-12-01, message worker 1
	msgStride int64 = 1000 << 22                                  // one second per message
	nMsgs           = 120
)

func msgID(i int) int64 { return msgBase + int64(i)*msgStride }

// seedMessages loads nMsgs messages into both schemas, oldest i=0.
func seedMessages(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("seed messages: %v", err)
		}
	}
	exec(`INSERT INTO messages (channel_id, id, author_id, content, created_at)
		SELECT $1, $2::bigint + n * $3::bigint, $4::bigint + n % 7, 'msg ' || n, '2026-12-01T00:00:00Z'::timestamptz + n * interval '1 second'
		FROM generate_series(0, $5::int - 1) n`, chGeneral, msgBase, msgStride, userBase, nMsgs)
	exec(`INSERT INTO messages_raw (channel_id, id, server_id, author_id, channel_name, server_name, author_name, content, created_at)
		SELECT m.channel_id, m.id, c.server_id, m.author_id, c.name, s.name, u.name, m.content, m.created_at
		FROM messages m JOIN channels c ON c.id = m.channel_id JOIN servers s ON s.id = c.server_id JOIN users u ON u.id = m.author_id`)

	// A member with no rating authors one message in server 2: its rank cannot exist.
	exec(`INSERT INTO users (id, name, is_synthetic) VALUES ($1, 'Unrated', true)`, unrated)
	exec(`INSERT INTO server_members VALUES ($1, $2, now())`, server2, unrated)
	for _, table := range []string{"messages", "messages_raw"} {
		if table == "messages" {
			exec(`INSERT INTO messages (channel_id, id, author_id, content, created_at) VALUES ($1, $2, $3, 'unranked', now())`, chServer2, msgBase, unrated)
		} else {
			exec(`INSERT INTO messages_raw (channel_id, id, server_id, author_id, channel_name, server_name, author_name, content, created_at)
				VALUES ($1, $2, $3, $4, 'general', 'LEC test', 'Unrated', 'unranked', now())`, chServer2, msgBase, server2, unrated)
		}
	}
}

// allIDs is the channel's history, newest first.
func allIDs() []string {
	ids := make([]string, nMsgs)
	for i := range nMsgs {
		ids[nMsgs-1-i] = strconv.FormatInt(msgID(i), 10)
	}
	return ids
}

type testAPI struct {
	t    *testing.T
	pool *pgxpool.Pool
	h    http.Handler
}

// newTestAPI mounts the real messaging handlers behind main's middleware chain on
// the test database, through the same connection store as production.
func newTestAPI(t *testing.T, pool *pgxpool.Pool) *testAPI {
	t.Helper()
	u, err := url.Parse(os.Getenv("TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + pool.Config().ConnConfig.Database
	st, err := store.Open(context.Background(), u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)
	queries, err := handler.LoadQueries(queryDir(t))
	if err != nil {
		t.Fatal(err)
	}
	ids, err := snowflake.New(3)
	if err != nil {
		t.Fatal(err)
	}
	m := handler.NewMessaging(st, queries, ids)
	t.Cleanup(m.Close) // registered after st.Close, so it runs first: the batcher flushes before the pool closes
	mux := http.NewServeMux()
	m.RegisterRoutes(mux)
	h := middleware.Chain(mux, middleware.RequestID, middleware.Identity, middleware.Mode("A0"), middleware.Mode1Semaphore, middleware.ServerTiming)
	return &testAPI{t: t, pool: pool, h: h}
}

func queryDir(t *testing.T) string {
	t.Helper()
	return strings.TrimSuffix(schemaDir(t), "/") + "/queries"
}

func (a *testAPI) do(method, path, step string, user int64, body string) *httptest.ResponseRecorder {
	a.t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("X-User-Id", strconv.FormatInt(user, 10))
	req.Header.Set("X-DB-Mode", step)
	rec := httptest.NewRecorder()
	a.h.ServeHTTP(rec, req)
	return rec
}

func (a *testAPI) page(path, step string) model.MessagesPage {
	a.t.Helper()
	rec := a.do("GET", path, step, userID(0), "")
	if rec.Code != http.StatusOK {
		a.t.Fatalf("%s GET %s: %d %s", step, path, rec.Code, rec.Body)
	}
	var p model.MessagesPage
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		a.t.Fatal(err)
	}
	return p
}

func ids(msgs []model.MessageResponse) []string {
	out := make([]string, len(msgs))
	for i, m := range msgs {
		out[i] = m.ID
	}
	return out
}

var offsetSteps = map[string]bool{"A0": true, "A1": true, "A1b": true, "A2": true}

// walk reads a channel's whole history the way the step paginates: OFFSET pages
// before A3, keyset cursors after, checking each page's cursor as it goes.
func (a *testAPI) walk(step string, channel int64, limit int) []model.MessageResponse {
	a.t.Helper()
	var all []model.MessageResponse
	page, before := 1, ""
	for range 1000 {
		path := fmt.Sprintf("/channels/%d/messages?limit=%d", channel, limit)
		if offsetSteps[step] {
			path += "&page=" + strconv.Itoa(page)
		} else if before != "" {
			path += "&before=" + before
		}
		p := a.page(path, step)
		all = append(all, p.Messages...)
		if !p.HasMore {
			if p.NextBefore != nil || p.NextPage != nil {
				a.t.Fatalf("%s %s: last page carries a cursor", step, path)
			}
			return all
		}
		if offsetSteps[step] {
			if p.NextPage == nil || *p.NextPage != page+1 || p.NextBefore != nil {
				a.t.Fatalf("%s %s: next_page = %v next_before = %v, want page %d", step, path, p.NextPage, p.NextBefore, page+1)
			}
			page = *p.NextPage
		} else {
			last := p.Messages[len(p.Messages)-1].ID
			if p.NextBefore == nil || *p.NextBefore != last || p.NextPage != nil {
				a.t.Fatalf("%s %s: next_before = %v, want %s", step, path, p.NextBefore, last)
			}
			before = *p.NextBefore
		}
	}
	a.t.Fatalf("%s: pagination did not end", step)
	return nil
}

// checkRankBadges compares every author's rank and MMR with the Go reference.
func checkRankBadges(t *testing.T, pool *pgxpool.Pool, step string, msgs []model.MessageResponse) {
	t.Helper()
	want := map[string]model.Author{}
	for _, r := range reference(t, pool, server1, false) {
		want[strconv.FormatInt(r.UserID, 10)] = model.Author{Rank: int(r.Rank), MMR: r.MMR}
	}
	for _, m := range msgs {
		w := want[m.Author.ID]
		if m.Author.Rank < 1 || m.Author.Rank != w.Rank || m.Author.MMR != w.MMR || m.Author.Name == "" {
			t.Fatalf("%s message %s: author %+v, want rank %d mmr %d", step, m.ID, m.Author, w.Rank, w.MMR)
		}
	}
}

func TestMessagingOffsetPagesAdvance(t *testing.T) {
	pool := newDB(t, preBucketMigrations...)
	seedMessages(t, pool)
	api := newTestAPI(t, pool)
	want := allIDs()

	for _, step := range []string{"A0", "A1", "A1b", "A2"} {
		var prev []string
		for p := 1; p <= 13; p++ {
			got := api.page(fmt.Sprintf("/channels/%d/messages?limit=10&page=%d", chGeneral, p), step)
			switch {
			case p <= 12:
				if len(got.Messages) != 10 || !slices.Equal(ids(got.Messages), want[(p-1)*10:p*10]) {
					t.Fatalf("%s page %d = %v, want %v", step, p, ids(got.Messages), want[(p-1)*10:p*10])
				}
				if slices.Equal(ids(got.Messages), prev) {
					t.Fatalf("%s page %d repeats page %d", step, p, p-1)
				}
				if p < 12 && (!got.HasMore || got.NextPage == nil || *got.NextPage != p+1) {
					t.Fatalf("%s page %d: has_more=%v next_page=%v", step, p, got.HasMore, got.NextPage)
				}
				if p == 12 && (got.HasMore || got.NextPage != nil) { // exactly the last full page
					t.Fatalf("%s page 12: has_more=%v next_page=%v, want the end", step, got.HasMore, got.NextPage)
				}
			default: // past the end of history: an empty page, not an error
				if len(got.Messages) != 0 || got.HasMore || got.NextPage != nil {
					t.Fatalf("%s page 13 = %+v, want empty", step, got)
				}
			}
			prev = ids(got.Messages)
		}
	}

	// A page size that does not divide the history ends on a short page.
	p3 := api.page(fmt.Sprintf("/channels/%d/messages?limit=50&page=3", chGeneral), "A0")
	if !slices.Equal(ids(p3.Messages), want[100:]) || p3.HasMore {
		t.Fatalf("A0 limit 50 page 3 = %v has_more=%v, want the last 20 messages", ids(p3.Messages), p3.HasMore)
	}
}

// Every step must expose the same history: OFFSET before A3, keyset after,
// raw tables before A6, normalized after, with exact rank badges throughout.
func TestMessagingStepsReturnSameHistory(t *testing.T) {
	pool := newDB(t, preBucketMigrations...)
	seedMessages(t, pool)
	api := newTestAPI(t, pool)
	want := allIDs()

	check := func(step string) {
		for _, limit := range []int{17, 50} {
			got := api.walk(step, chGeneral, limit)
			if !slices.Equal(ids(got), want) {
				t.Fatalf("%s limit %d: history differs (%d messages)\n got %v\nwant %v", step, limit, len(got), ids(got), want)
			}
			checkRankBadges(t, pool, step, got)
		}
	}
	for _, step := range preBucketSteps {
		check(step)
	}
	applyMigration(t, pool, "A11")
	check("A11")
}

func TestMessagingLatestAndOldest(t *testing.T) {
	pool := newDB(t, preBucketMigrations...)
	seedMessages(t, pool)
	api := newTestAPI(t, pool)
	want := allIDs()

	for _, step := range []string{"A0", "A4", "A6", "A10"} {
		// Latest page is the newest 50, newest first.
		latest := api.page(fmt.Sprintf("/channels/%d/messages", chGeneral), step)
		if !slices.Equal(ids(latest.Messages), want[:50]) || !latest.HasMore {
			t.Fatalf("%s latest page = %v", step, ids(latest.Messages))
		}

		// Oldest window: the oldest 50 in newest-first order; nothing is older, so no cursor.
		oldest := api.page(fmt.Sprintf("/channels/%d/messages/oldest", chGeneral), step)
		if !slices.Equal(ids(oldest.Messages), want[nMsgs-50:]) {
			t.Fatalf("%s oldest = %v, want %v", step, ids(oldest.Messages), want[nMsgs-50:])
		}
		if oldest.HasMore || oldest.NextBefore != nil || oldest.NextPage != nil {
			t.Fatalf("%s oldest carries newer-direction metadata: %+v", step, oldest)
		}
		checkRankBadges(t, pool, step, oldest.Messages)

		// An empty channel is an empty array (never null); a missing one is 404.
		rec := api.do("GET", fmt.Sprintf("/channels/%d/messages", chEmpty), step, userID(0), "")
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"messages":[]`) {
			t.Fatalf("%s empty channel: %d %s", step, rec.Code, rec.Body)
		}
		rec = api.do("GET", fmt.Sprintf("/channels/%d/messages/oldest", chEmpty), step, userID(0), "")
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"messages":[]`) {
			t.Fatalf("%s empty oldest: %d %s", step, rec.Code, rec.Body)
		}
		for _, path := range []string{"/channels/1789000000000099999/messages", "/channels/1789000000000099999/messages/oldest", "/servers/1789000000000099999/channels"} {
			if rec := api.do("GET", path, step, userID(0), ""); rec.Code != http.StatusNotFound {
				t.Fatalf("%s GET %s = %d, want 404", step, path, rec.Code)
			}
		}
	}
}

func TestMessagingRankFailuresAreNotRankZero(t *testing.T) {
	pool := newDB(t, preBucketMigrations...)
	seedMessages(t, pool)
	api := newTestAPI(t, pool)
	for _, step := range []string{"A0", "A4", "A10"} {
		rec := api.do("GET", fmt.Sprintf("/channels/%d/messages", chServer2), step, userID(0), "")
		if rec.Code != http.StatusInternalServerError || strings.Contains(rec.Body.String(), `"rank":0`) {
			t.Fatalf("%s author without a rating: %d %s, want 500", step, rec.Code, rec.Body)
		}
	}
	// Mode 3 ranks are not built: the answer is 503 for every read and write, never a 500 or rank 0.
	for _, step := range []string{"A12", "A13", "3"} {
		for _, c := range []struct{ method, path, body string }{
			{"GET", fmt.Sprintf("/channels/%d/messages", chGeneral), ""},
			{"GET", fmt.Sprintf("/channels/%d/messages/oldest", chGeneral), ""},
			{"POST", fmt.Sprintf("/channels/%d/messages", chGeneral), `{"content":"x"}`},
		} {
			if rec := api.do(c.method, c.path, step, userID(0), c.body); rec.Code != http.StatusServiceUnavailable {
				t.Fatalf("%s %s %s = %d %s, want 503", step, c.method, c.path, rec.Code, rec.Body)
			}
		}
	}
	var n int
	_ = pool.QueryRow(context.Background(), `SELECT count(*) FROM messages WHERE content = 'x'`).Scan(&n)
	if n != 0 {
		t.Fatalf("a 503 Mode 3 write committed %d rows", n)
	}
}

func TestMessagingTimingIsMeasured(t *testing.T) {
	pool := newDB(t, preBucketMigrations...)
	seedMessages(t, pool)
	api := newTestAPI(t, pool)
	for _, step := range []string{"A0", "A4", "A10"} {
		rec := api.do("GET", fmt.Sprintf("/channels/%d/messages", chGeneral), step, userID(0), "")
		ms, err := strconv.ParseFloat(rec.Header().Get("X-Query-Time-Ms"), 64)
		if err != nil || ms <= 0 {
			t.Fatalf("%s X-Query-Time-Ms = %q, want a measured database time", step, rec.Header().Get("X-Query-Time-Ms"))
		}
	}
}

func (a *testAPI) send(step string, channel, user int64, content string) *httptest.ResponseRecorder {
	return a.do("POST", fmt.Sprintf("/channels/%d/messages", channel), step, user, fmt.Sprintf(`{"content":%q}`, content))
}

func countRows(t *testing.T, pool *pgxpool.Pool, table, content string) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(context.Background(), `SELECT count(*) FROM `+table+` WHERE content = $1`, content).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// A6 inserts through the membership-checked named query and A10 through the
// micro-batch writer; both must refuse the same writers the same way.
func TestMessagingWritersAreRejectedAlike(t *testing.T) {
	pool := newDB(t, preBucketMigrations...)
	seedMessages(t, pool)
	api := newTestAPI(t, pool)

	for _, step := range []string{"A0", "A6", "A10"} {
		table := "messages"
		if offsetSteps[step] {
			table = "messages_raw"
		}
		tag := "write-" + step

		// A valid member gets 201 with a rank, and the row is durable before the reply.
		rec := api.send(step, chGeneral, userID(3), tag)
		if rec.Code != http.StatusCreated {
			t.Fatalf("%s member send: %d %s", step, rec.Code, rec.Body)
		}
		var msg model.MessageResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &msg); err != nil {
			t.Fatal(err)
		}
		if msg.Author.Rank < 1 || msg.Author.Name == "" || msg.Content != tag {
			t.Fatalf("%s response = %+v", step, msg)
		}
		if n := countRows(t, pool, table, tag); n != 1 {
			t.Fatalf("%s: %d rows after an acknowledged write, want 1", step, n)
		}
		latest := api.page(fmt.Sprintf("/channels/%d/messages?limit=1", chGeneral), step)
		if len(latest.Messages) != 1 || latest.Messages[0].ID != msg.ID || latest.Messages[0].Content != tag {
			t.Fatalf("%s: acknowledged message %s missing from latest feed: %+v", step, msg.ID, latest.Messages)
		}

		// A user in no server, a user who is not in this server, an unknown channel and an unknown user: 404, nothing stored.
		bad := tag + "-bad"
		for name, c := range map[string]struct{ channel, user int64 }{
			"non-member":      {chGeneral, nonMember},
			"other server":    {chServer2, userID(100)}, // member of server 1 only
			"unknown channel": {1789000000000099999, userID(3)},
			"unknown author":  {chGeneral, 1789000000099999999},
		} {
			if rec := api.send(step, c.channel, c.user, bad); rec.Code != http.StatusNotFound {
				t.Fatalf("%s %s: %d %s, want 404", step, name, rec.Code, rec.Body)
			}
		}
		if n := countRows(t, pool, table, bad); n != 0 {
			t.Fatalf("%s: %d rejected rows were stored", step, n)
		}
	}
}

// One bad writer in a micro-batch must not fail the others, and a failed COPY
// falls back to per-row inserts so a duplicate ID only fails itself.
func TestMessagingBatchIsolatesBadRows(t *testing.T) {
	pool := newDB(t, preBucketMigrations...)
	seedMessages(t, pool)
	u, _ := url.Parse(os.Getenv("TEST_DATABASE_URL"))
	u.Path = "/" + pool.Config().ConnConfig.Database
	st, err := store.Open(context.Background(), u.String())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	queries, err := handler.LoadQueries(queryDir(t))
	if err != nil {
		t.Fatal(err)
	}

	now := time.Now()
	row := func(id int64, channel, author int64, content string) *handler.MessageBatch {
		return &handler.MessageBatch{ChannelID: channel, ID: id, AuthorID: author, Content: content, CreatedAt: now, Done: make(chan handler.BatchResult, 1)}
	}
	base := msgBase + 1_000_000
	run := func(rows ...*handler.MessageBatch) []error {
		b := handler.NewBatcher(st, queries)
		for _, r := range rows { // queued before Start, so they form one batch
			if err := b.Enqueue(context.Background(), r); err != nil {
				t.Fatal(err)
			}
		}
		b.Start()
		out := make([]error, len(rows))
		for i, r := range rows {
			select {
			case res := <-r.Done:
				out[i] = res.Err
			case <-time.After(10 * time.Second):
				t.Fatal("batch writer never answered")
			}
		}
		b.Stop()
		return out
	}

	// Mixed batch: bad rows get their own error, valid rows commit.
	errs := run(
		row(base+1, chGeneral, userID(1), "mix"),
		row(base+2, chGeneral, nonMember, "mix"),           // not a member
		row(base+3, 1789000000000099999, userID(1), "mix"), // unknown channel
		row(base+4, chGeneral, userID(2), "mix"),
		row(base+5, chServer2, userID(100), "mix"), // member of the other server only
		row(base+6, chGeneral, userID(3), "mix"),
	)
	for i, wantOK := range []bool{true, false, false, true, false, true} {
		if (errs[i] == nil) != wantOK {
			t.Fatalf("row %d: err = %v, want ok=%v", i, errs[i], wantOK)
		}
	}
	if n := countRows(t, pool, "messages", "mix"); n != 3 {
		t.Fatalf("mixed batch stored %d rows, want the 3 valid ones", n)
	}

	// A duplicate ID makes COPY fail as a whole; the neighbours still commit.
	errs = run(
		row(base+10, chGeneral, userID(1), "dup"),
		row(base+11, chGeneral, userID(2), "dup"),
		row(base+11, chGeneral, userID(3), "dup"), // same primary key as the row before
		row(base+12, chGeneral, userID(4), "dup"),
	)
	failed := 0
	for _, err := range errs {
		if err != nil {
			failed++
		}
	}
	if failed != 1 || errs[2] == nil && errs[1] == nil {
		t.Fatalf("duplicate batch errors = %v, want exactly one failure", errs)
	}
	if n := countRows(t, pool, "messages", "dup"); n != 3 {
		t.Fatalf("duplicate batch stored %d rows, want 3", n)
	}
}

// Stop flushes rows already queued before the pool goes away, and later writers are refused.
func TestMessagingShutdownFlushesQueuedWrites(t *testing.T) {
	pool := newDB(t, preBucketMigrations...)
	seedMessages(t, pool)
	u, _ := url.Parse(os.Getenv("TEST_DATABASE_URL"))
	u.Path = "/" + pool.Config().ConnConfig.Database
	st, err := store.Open(context.Background(), u.String())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	queries, err := handler.LoadQueries(queryDir(t))
	if err != nil {
		t.Fatal(err)
	}

	b := handler.NewBatcher(st, queries)
	b.Start()
	var rows []*handler.MessageBatch
	for i := range 20 {
		r := &handler.MessageBatch{ChannelID: chGeneral, ID: msgBase + 2_000_000 + int64(i), AuthorID: userID(i % 7), Content: "flush", CreatedAt: time.Now(), Done: make(chan handler.BatchResult, 1)}
		if err := b.Enqueue(context.Background(), r); err != nil {
			t.Fatal(err)
		}
		rows = append(rows, r)
	}
	b.Stop() // returns only after the queued rows committed
	for i, r := range rows {
		select {
		case res := <-r.Done:
			if res.Err != nil {
				t.Fatalf("row %d: %v", i, res.Err)
			}
		default:
			t.Fatalf("row %d unanswered after Stop", i)
		}
	}
	if n := countRows(t, pool, "messages", "flush"); n != 20 {
		t.Fatalf("%d rows committed by shutdown, want 20", n)
	}
	err = b.Enqueue(context.Background(), &handler.MessageBatch{Done: make(chan handler.BatchResult, 1)})
	if !errors.Is(err, handler.ErrBatcherClosed) {
		t.Fatalf("Enqueue after Stop = %v", err)
	}
}

// 200 concurrent A10 sends where one in four is invalid: valid ones all 201 and
// stored once, invalid ones 404 and absent.
func TestMessagingConcurrentMixedWriters(t *testing.T) {
	pool := newDB(t, preBucketMigrations...)
	seedMessages(t, pool)
	api := newTestAPI(t, pool)

	const n = 200
	codes := make([]int, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			user, channel := userID(i%50), chGeneral
			switch i % 4 {
			case 1:
				user = nonMember
			case 2:
				channel = 1789000000000099999
			}
			codes[i] = api.send("A10", channel, user, fmt.Sprintf("burst-%d", i)).Code
		}()
	}
	wg.Wait()
	for i, code := range codes {
		want, rows := http.StatusCreated, 1
		if i%4 == 1 || i%4 == 2 {
			want, rows = http.StatusNotFound, 0
		}
		if code != want {
			t.Fatalf("send %d: %d, want %d", i, code, want)
		}
		if got := countRows(t, pool, "messages", fmt.Sprintf("burst-%d", i)); got != rows {
			t.Fatalf("send %d stored %d rows, want %d", i, got, rows)
		}
	}
}

func TestMessagingChannelsAndSearch(t *testing.T) {
	pool := newDB(t, preBucketMigrations...)
	seedMessages(t, pool)
	api := newTestAPI(t, pool)

	for _, step := range []string{"A0", "A6", "A10"} {
		rec := api.do("GET", fmt.Sprintf("/servers/%d/channels", server1), step, userID(0), "")
		var list model.ChannelList
		if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil || rec.Code != 200 || len(list.Channels) != 2 {
			t.Fatalf("%s channels: %d %s", step, rec.Code, rec.Body)
		}

		rec = api.do("GET", fmt.Sprintf("/servers/%d/search?q=zzzz-no-match", server1), step, userID(0), "")
		if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"messages":[]`) {
			t.Fatalf("%s empty search: %d %s", step, rec.Code, rec.Body)
		}
		rec = api.do("GET", "/servers/1789000000000099999/search?q=msg", step, userID(0), "")
		if rec.Code != 404 {
			t.Fatalf("%s search of a missing server: %d", step, rec.Code)
		}
	}

	rec := api.do("GET", fmt.Sprintf("/servers/%d/search?q=msg&limit=5", server1), "A0", userID(0), "")
	var res model.SearchResult
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil || rec.Code != 200 || len(res.Messages) != 5 {
		t.Fatalf("A0 search: %d %s", rec.Code, rec.Body)
	}
	if want := allIDs()[:5]; !slices.Equal(ids(res.Messages), want) { // newest matches first
		t.Fatalf("A0 search order = %v, want %v", ids(res.Messages), want)
	}
	checkRankBadges(t, pool, "A0", res.Messages)
}
