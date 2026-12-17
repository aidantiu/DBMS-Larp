package elo

import (
	"math/rand/v2"
	"testing"
)

func five(m int) []int { return []int{m, m, m, m, m} }

func TestEvenMatch(t *testing.T) {
	n1, n2, err := Apply(five(Start), five(Start), 1)
	if err != nil {
		t.Fatal(err)
	}
	for i := range n1 {
		if n1[i] != 1516 || n2[i] != 1484 {
			t.Fatalf("even match: got %v / %v, want 1516 / 1484", n1, n2)
		}
	}
	n1, n2, _ = Apply(five(Start), five(Start), 2)
	if n1[0] != 1484 || n2[0] != 1516 {
		t.Fatalf("team 2 win: got %d / %d", n1[0], n2[0])
	}
}

func TestUpsetPaysMore(t *testing.T) {
	fav, _ := Delta(five(1800), five(1400), 1)
	upset, _ := Delta(five(1800), five(1400), 2)
	if fav <= 0 || fav >= 16 {
		t.Fatalf("favourite win delta %d, want 1..15", fav)
	}
	if -upset <= 16 || -upset > K {
		t.Fatalf("upset loss delta %d, want -17..-32", upset)
	}
}

func TestTeamAverageNotIndividual(t *testing.T) {
	// Same average (1500), different spread: identical delta.
	a, _ := Delta([]int{1100, 1300, 1500, 1700, 1900}, five(1500), 1)
	b, _ := Delta(five(1500), five(1500), 1)
	if a != b {
		t.Fatalf("delta depends on spread: %d vs %d", a, b)
	}
}

func TestSumPreservedAndBounded(t *testing.T) {
	r := rand.New(rand.NewPCG(1, 2))
	for range 10000 {
		t1, t2 := make([]int, 5), make([]int, 5)
		for i := range 5 {
			t1[i], t2[i] = 800+r.IntN(1600), 800+r.IntN(1600)
		}
		w := 1 + r.IntN(2)
		n1, n2, err := Apply(t1, t2, w)
		if err != nil {
			t.Fatal(err)
		}
		before, after := 0, 0
		for i := range 5 {
			before += t1[i] + t2[i]
			after += n1[i] + n2[i]
			if d := n1[i] - t1[i]; d < -K || d > K || (w == 1 && d < 0) || (w == 2 && d > 0) {
				t.Fatalf("bad delta %d for winner %d", d, w)
			}
		}
		if before != after {
			t.Fatalf("sum changed: %d -> %d", before, after)
		}
	}
}

func TestRejectsBadInput(t *testing.T) {
	if _, err := Delta([]int{1500}, five(1500), 1); err == nil {
		t.Fatal("accepted a one-player team")
	}
	if _, err := Delta(five(1500), five(1500), 0); err == nil {
		t.Fatal("accepted winner 0")
	}
}
