package main

import (
	"context"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/redis/go-redis/v9"
)

func TestRankRebuildAtomicPublishAndNumericTies(t *testing.T) {
	ctx := context.Background()
	mini := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: mini.Addr()})
	defer func() { _ = client.Close() }()
	if err := client.Set(ctx, "unrelated", "preserve", 0).Err(); err != nil {
		t.Fatal(err)
	}
	if err := client.ZAdd(ctx, rankKey(1), redis.Z{Score: 1, Member: rankMember(99)}).Err(); err != nil {
		t.Fatal(err)
	}
	if err := client.ZAdd(ctx, rankKey(3), redis.Z{Score: 1, Member: rankMember(99)}).Err(); err != nil {
		t.Fatal(err)
	}
	b, err := newRankRebuild(ctx, client)
	if err != nil {
		t.Fatal(err)
	}
	defer b.cleanup()
	if err = b.stage(ctx, []ratingRow{{1, 9, 1500}, {1, 10, 1500}, {1, 9007199254740993, 1500}, {2, 12, 1400}}); err != nil {
		t.Fatal(err)
	}
	if got := client.ZCard(ctx, rankKey(1)).Val(); got != 1 {
		t.Fatal("live rank changed during staging")
	}
	if err = b.publish(ctx); err != nil {
		t.Fatal(err)
	}
	got, err := client.ZRevRange(ctx, rankKey(1), 0, -1).Result()
	if err != nil {
		t.Fatal(err)
	}
	want := []string{rankMember(9007199254740993), rankMember(10), rankMember(9)}
	for i, v := range want {
		if got[i] != v {
			t.Fatalf("numeric tie order: %v", got)
		}
	}
	if client.Exists(ctx, rankKey(3)).Val() != 0 {
		t.Fatal("stale rank set survived rebuild")
	}
	if client.Get(ctx, "unrelated").Val() != "preserve" {
		t.Fatal("unrelated key modified")
	}
	if client.TTL(ctx, rankKey(1)).Val() != -time.Nanosecond {
		t.Fatal("live rank set has staging TTL")
	}
	// Missing staging must reject the entire swap before any live set changes.
	broken, err := newRankRebuild(ctx, client)
	if err != nil {
		t.Fatal(err)
	}
	defer broken.cleanup()
	if err = broken.stage(ctx, []ratingRow{{1, 77, 1700}, {2, 88, 1800}}); err != nil {
		t.Fatal(err)
	}
	if err = client.Del(ctx, broken.keys[1]).Err(); err != nil {
		t.Fatal(err)
	}
	if err = broken.publish(ctx); err == nil {
		t.Fatal("published missing staging")
	}
	if got := client.ZCard(ctx, rankKey(1)).Val(); got != 3 {
		t.Fatal("partial publish corrupted live set")
	}
}
func TestRankEmptySnapshotAndKeyBoundary(t *testing.T) {
	ctx := context.Background()
	mini := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: mini.Addr()})
	defer func() { _ = client.Close() }()
	for _, key := range []string{"rank:other", "rank:{01}", "rank:{-1}"} {
		if err := client.Set(ctx, key, "preserve", 0).Err(); err != nil {
			t.Fatal(err)
		}
	}
	if err := client.ZAdd(ctx, rankKey(1), redis.Z{Score: 1, Member: "stale"}).Err(); err != nil {
		t.Fatal(err)
	}
	b, err := newRankRebuild(ctx, client)
	if err != nil {
		t.Fatal(err)
	}
	if err = b.publish(ctx); err != nil {
		t.Fatal(err)
	}
	if client.Exists(ctx, rankKey(1)).Val() != 0 {
		t.Fatal("empty snapshot retained stale set")
	}
	for _, key := range []string{"rank:other", "rank:{01}", "rank:{-1}"} {
		if client.Get(ctx, key).Val() != "preserve" {
			t.Fatal("key outside namespace modified")
		}
	}
}
