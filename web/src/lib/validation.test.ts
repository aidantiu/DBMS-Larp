import { describe, expect, it } from 'vitest';
import { isId, runnerMode, usesOffset } from './models';
import { parseDurationMs, parseRateLadder } from './validation';

describe('wide identity and pagination inputs', () => {
  it('preserves valid wide IDs while rejecting malformed or out-of-int64 identity input', () => {
    expect(isId('1789000000000000011')).toBe(true);
    expect(isId('9223372036854775807')).toBe(true);
    for (const value of ['0', '01', '-1', '1.5', '9e18', '9223372036854775808', '']) expect(isId(value)).toBe(false);
  });
  it('switches pagination only at A3, including the A1b exception, and maps mode aliases for the runner', () => {
    for (const value of ['1', 'A0', 'A1', 'A1b', 'A2'] as const) expect(usesOffset(value)).toBe(true);
    for (const value of ['2', '3', 'A3', 'A8b', 'A13'] as const) expect(usesOffset(value)).toBe(false);
    expect(runnerMode('2')).toBe('mode2');
    expect(runnerMode('A1b')).toBe('A1b');
  });
});

describe('operator load form inputs', () => {
  it('accepts bounded whole-rate ladders and rejects empty, fractional or excessive rates', () => {
    expect(parseRateLadder('100, 200, 1000, 1500')).toEqual([100, 200, 1000, 1500]);
    for (const value of ['', '100,,200', '0', '-1', '1501', '1.5', '1e3']) expect(parseRateLadder(value)).toBeNull();
  });
  it('accepts positive supported durations and rejects zero, partial or non-finite input', () => {
    expect(parseDurationMs('5m')).toBe(300_000);
    expect(parseDurationMs('1m30s')).toBe(90_000);
    expect(parseDurationMs('0.5s')).toBe(500);
    expect(parseDurationMs('250ms')).toBe(250);
    for (const value of ['', '0s', '-1s', '5', '5m trailing', 'Infinitys', '1m 2s']) expect(parseDurationMs(value)).toBeNull();
  });
});
