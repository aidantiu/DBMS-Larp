package rank

import (
	"cmp"
	"slices"
)

// Rating is one player's MMR in a server, as read straight from the table.
type Rating struct {
	UserID int64
	MMR    int
}

// Reference ranks a whole server in Go. It is the oracle the equivalence tests
// compare every SQL step (and later Redis) against: sort by MMR descending,
// then user ID descending, and number from 1.
func Reference(ratings []Rating) []Rank {
	sorted := slices.Clone(ratings)
	slices.SortFunc(sorted, func(a, b Rating) int {
		if c := cmp.Compare(b.MMR, a.MMR); c != 0 {
			return c
		}
		return cmp.Compare(b.UserID, a.UserID)
	})
	out := make([]Rank, len(sorted))
	for i, r := range sorted {
		out[i] = Rank{UserID: r.UserID, MMR: r.MMR, Rank: int64(i + 1)}
	}
	return out
}
