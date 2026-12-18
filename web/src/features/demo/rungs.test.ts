import { describe, expect, it } from 'vitest';
import { currentRung, readRung, rungWindows } from './rungs';

const start = 1_000_000;
const windows = rungWindows(start, [100, 1000], 60);
/** One sample every 5 s across both rungs: [time, value]. */
const flat = (value: (time: number) => number) => Array.from({ length: 25 }, (_, i) => [start + i * 5, value(start + i * 5)] as [number, number]);

describe('ladder rungs', () => {
  it('places rungs back to back and reports the one running now', () => {
    expect(windows.map(window => [window.start, window.end])).toEqual([[start, start + 60], [start + 60, start + 120]]);
    expect(currentRung(windows, start - 1)).toBeNull();
    expect(currentRung(windows, start + 59)).toBe(0);
    expect(currentRung(windows, start + 60)).toBe(1);
    expect(currentRung(windows, start + 120)).toBeNull();
  });

  it('passes a rung that serves its rate under the p95 gate and fails one that does not', () => {
    const series = {
      rps: flat(time => time < start + 60 ? 99 : 700),
      p95: flat(time => time < start + 60 ? 0.04 : 0.25),
      errors: flat(() => 0),
    };
    expect(readRung(windows[0], series, start + 200)).toMatchObject({ verdict: 'pass', rps: 99, p95Seconds: 0.04 });
    expect(readRung(windows[1], series, start + 200)).toMatchObject({ verdict: 'fail', rps: 700 });
  });

  it('ignores the first 30 s and the boundary sample that belongs to the next rung', () => {
    // A ramp-in spike before settling and a slow sample exactly at the boundary must not fail rung 1.
    const series = {
      rps: flat(() => 100),
      p95: flat(time => time < start + 30 || time === start + 60 ? 2 : 0.05),
      errors: flat(() => 0),
    };
    expect(readRung(windows[0], series, start + 200).verdict).toBe('pass');
  });

  it('waits before the rung settles, measures during it and fails on errors', () => {
    const series = { rps: flat(() => 100), p95: flat(() => 0.05), errors: flat(() => 0.02) };
    expect(readRung(windows[0], series, start + 10).verdict).toBe('waiting');
    expect(readRung(windows[0], series, start + 45)).toMatchObject({ verdict: 'measuring', rps: 100 });
    expect(readRung(windows[0], series, start + 61).verdict).toBe('fail');
    expect(readRung(windows[0], { rps: [], p95: [], errors: [] }, start + 61).verdict).toBe('no-data');
  });

  it('gives no verdict to a rung the run cut short and marks later rungs not run', () => {
    const series = { rps: flat(() => 100), p95: flat(() => 0.05), errors: flat(() => 0) };
    // Cancelled 45 s into rung 1.
    expect(readRung(windows[0], series, start + 45, true)).toMatchObject({ verdict: 'stopped', rps: 100 });
    expect(readRung(windows[1], series, start + 45, true).verdict).toBe('not-run');
    // Finished normally: completed rungs keep their verdicts.
    expect(readRung(windows[1], series, start + 120, true).verdict).toBe('fail');
  });
});
