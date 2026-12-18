import { GATE } from './presets';

// k6 runs one constant-arrival-rate scenario per rung, back to back (loadtest/k6/lib/common.js),
// so rung i covers [start + i·hold, start + (i+1)·hold). Verdicts read the server-side series
// from Prometheus; they are a live reading, not the stored gate evidence (#24).

export interface RungWindow { index: number; target: number; start: number; end: number }

export function rungWindows(startedAt: number, ladder: readonly number[], holdSeconds: number): RungWindow[] {
  return ladder.map((target, index) => ({ index, target, start: startedAt + index * holdSeconds, end: startedAt + (index + 1) * holdSeconds }));
}

/** Index of the rung running at `now`, or null before the first and after the last. */
export function currentRung(windows: readonly RungWindow[], now: number): number | null {
  const rung = windows.find(window => now >= window.start && now < window.end);
  return rung ? rung.index : null;
}

/** The 10 s rate windows (dbms-demo panels 1–3), plus k6 start-up and scrape lag, need this long into a rung before they describe only that rung. */
export const SETTLE_SECONDS = 15;

export type Verdict = 'waiting' | 'measuring' | 'pass' | 'fail' | 'no-data' | 'stopped' | 'not-run';

export interface RungReading {
  index: number;
  target: number;
  rps: number | null;
  p95Seconds: number | null;
  errorRate: number | null;
  verdict: Verdict;
}

type Points = readonly (readonly [number, number])[];

function inWindow(points: Points, from: number, to: number): number[] {
  return points.filter(([time, value]) => time >= from && time < to && Number.isFinite(value)).map(([, value]) => value);
}

const mean = (values: readonly number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;

function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Mean server RPS, median server p95 and mean error ratio over the settled part of a rung.
 * PASS: p95 under 200 ms (ADR-0030), errors under 1%, and at least 95% of the target rate actually served.
 * A rung still in progress shows its readings so far as `measuring`. With `ended`, `now` is when
 * the run finished: a rung it cut short is `stopped` (no verdict) and a later one `not-run`.
 */
export function readRung(window: RungWindow, series: { rps: Points; p95: Points; errors: Points }, now: number, ended = false): RungReading {
  const from = window.start + Math.min(SETTLE_SECONDS, (window.end - window.start) / 2);
  const base = { index: window.index, target: window.target };
  if (ended && now <= window.start) return { ...base, rps: null, p95Seconds: null, errorRate: null, verdict: 'not-run' };
  if (now < from) return { ...base, rps: null, p95Seconds: null, errorRate: null, verdict: ended ? 'stopped' : 'waiting' };
  // The sample at window.end already belongs to the next rung.
  const to = Math.min(now + 1, window.end);
  const rps = mean(inWindow(series.rps, from, to));
  const p95Seconds = median(inWindow(series.p95, from, to));
  const errorRate = mean(inWindow(series.errors, from, to));
  if (now < window.end) return { ...base, rps, p95Seconds, errorRate, verdict: ended ? 'stopped' : 'measuring' };
  if (rps === null || p95Seconds === null) return { ...base, rps, p95Seconds, errorRate, verdict: 'no-data' };
  const pass = p95Seconds < GATE.p95Seconds && (errorRate ?? 0) < GATE.errorRate && rps >= window.target * 0.95;
  return { ...base, rps, p95Seconds, errorRate, verdict: pass ? 'pass' : 'fail' };
}
