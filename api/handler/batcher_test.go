package handler_test

import (
	"testing"

	"github.com/aidantiu/DBMS-Larp/api/handler"
)

func TestUsesMicroBatch(t *testing.T) {
	cases := []struct {
		step string
		want bool
	}{
		{"A0", false},
		{"A1", false},
		{"A1b", false},
		{"A2", false},
		{"A3", false},
		{"A4", false},
		{"A5", false},
		{"A6", false},
		{"A7", false},
		{"A8", false},
		{"A8b", false},
		{"A10", true},  // micro-batch starts at A10
		{"A11", true},
		{"A12", true},
		{"A13", true},
	}

	for _, c := range cases {
		if got := handler.UsesMicroBatch(c.step); got != c.want {
			t.Errorf("UsesMicroBatch(%q) = %v, want %v", c.step, got, c.want)
		}
	}
}
