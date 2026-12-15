package main

import (
	"bufio"
	"encoding/json"
	"io"
	"os"
	"sort"
	"time"
)

type event struct {
	T         int64   `json:"t"`
	RPS       float64 `json:"rps"`
	P95MS     float64 `json:"p95_ms"`
	ErrorRate float64 `json:"error_rate"`
}

type bucket struct {
	reqs    float64
	durs    []float64
	failSum float64
	failN   float64
}

func (b *bucket) event(t int64) event {
	e := event{T: t, RPS: b.reqs}
	if n := len(b.durs); n > 0 {
		sort.Float64s(b.durs)
		idx := (95*n + 99) / 100 // nearest rank
		e.P95MS = b.durs[idx-1]
	}
	if b.failN > 0 {
		e.ErrorRate = b.failSum / b.failN
	}
	return e
}

type point struct {
	Type   string `json:"type"`
	Metric string `json:"metric"`
	Data   struct {
		Time  time.Time `json:"time"`
		Value float64   `json:"value"`
	} `json:"data"`
}

// aggregator turns k6 JSON lines into per-second events. A second is emitted
// once a point from a later second has been seen, or on flush.
type aggregator struct {
	buckets map[int64]*bucket
	max     int64
	emit    func(event)
}

func newAggregator(emit func(event)) *aggregator {
	return &aggregator{buckets: map[int64]*bucket{}, emit: emit}
}

func (a *aggregator) addLine(line []byte) {
	var p point
	if json.Unmarshal(line, &p) != nil || p.Type != "Point" {
		return
	}
	switch p.Metric {
	case "http_reqs", "http_req_duration", "http_req_failed":
	default:
		return
	}
	s := p.Data.Time.Unix()
	b := a.buckets[s]
	if b == nil {
		b = &bucket{}
		a.buckets[s] = b
	}
	switch p.Metric {
	case "http_reqs":
		b.reqs += p.Data.Value
	case "http_req_duration":
		b.durs = append(b.durs, p.Data.Value)
	case "http_req_failed":
		b.failSum += p.Data.Value
		b.failN++
	}
	if s > a.max {
		a.max = s
	}
	a.drain(false)
}

func (a *aggregator) drain(all bool) {
	secs := make([]int64, 0, len(a.buckets))
	for s := range a.buckets {
		if all || s < a.max {
			secs = append(secs, s)
		}
	}
	sort.Slice(secs, func(i, j int) bool { return secs[i] < secs[j] })
	for _, s := range secs {
		a.emit(a.buckets[s].event(s))
		delete(a.buckets, s)
	}
}

// tail follows path, feeding complete lines to the aggregator until done is
// closed, then reads the remainder and flushes.
func tail(path string, done <-chan struct{}, a *aggregator) {
	var f *os.File
	var r *bufio.Reader
	var partial []byte
	pump := func() {
		if f == nil {
			var err error
			if f, err = os.Open(path); err != nil { // #nosec G304 -- path is the k6 output file in our temp dir
				f = nil
				return
			}
			r = bufio.NewReader(f)
		}
		for {
			chunk, err := r.ReadBytes('\n')
			partial = append(partial, chunk...)
			if err != nil {
				if err != io.EOF {
					return
				}
				return
			}
			a.addLine(partial)
			partial = partial[:0]
		}
	}
	tk := time.NewTicker(250 * time.Millisecond)
	defer tk.Stop()
	for {
		select {
		case <-done:
			pump()
			if len(partial) > 0 {
				a.addLine(partial)
			}
			a.drain(true)
			if f != nil {
				_ = f.Close()
			}
			return
		case <-tk.C:
			pump()
		}
	}
}
