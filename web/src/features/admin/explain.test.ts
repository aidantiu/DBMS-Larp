import { describe, expect, it } from 'vitest';
import { findUnsafeNumber, parseExplainParams, parseQueryName } from './explain';
import { activeRunIdFromBody, parseRunId, runModeLabel, validateRunForm } from './runs';

describe('explain parameters', () => {
  it('keeps quoted wide IDs exactly and accepts safe numbers', () => {
    const result = parseExplainParams('["1789000000000000030", 50, 1.5, null, {"k": "1789000000000000031"}]');
    expect(result).toEqual({ ok: true, params: ['1789000000000000030', 50, 1.5, null, { k: '1789000000000000031' }] });
  });

  it('rejects an unquoted wide ID and tells the operator to quote it', () => {
    const result = parseExplainParams('[1789000000000000030, 50]');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/1789000000000000030.*Quote database IDs as strings/);
  });

  it('rejects unsafe exponent and negative forms but ignores digits inside strings', () => {
    expect(findUnsafeNumber('[1e300]')).toBe('1e300');
    expect(findUnsafeNumber('[-9007199254740993]')).toBe('-9007199254740993');
    expect(findUnsafeNumber('["9007199254740993 and \\" 99999999999999999999"]')).toBeNull();
  });

  it('rejects invalid JSON and non-array JSON', () => {
    expect(parseExplainParams('["a"').ok).toBe(false);
    expect(parseExplainParams('{"id": "1"}').ok).toBe(false);
    expect(parseExplainParams('"1789000000000000030"').ok).toBe(false);
    expect(parseExplainParams('   ').ok).toBe(false);
  });

  it('accepts query names only, never SQL text', () => {
    expect(parseQueryName(' channel_page ')).toBe('channel_page');
    expect(parseQueryName('select * from messages')).toBeNull();
    expect(parseQueryName('')).toBeNull();
  });
});

describe('run form helpers', () => {
  it('requires an explicit valid ladder and a positive hold', () => {
    expect(validateRunForm({ ladder: '100, 200, 1000', hold: '5m' })).toMatchObject({ errors: {}, ladder: [100, 200, 1000], hold: '5m' });
    expect(validateRunForm({ ladder: '100, 1600', hold: '0s' }).errors).toEqual({
      ladder: expect.stringContaining('1 to 1500'),
      hold: expect.stringContaining('positive hold'),
    });
    expect(validateRunForm({ ladder: '', hold: '-5s' }).ladder).toBeNull();
  });

  it('reads the active run from a 409 body defensively', () => {
    expect(activeRunIdFromBody({ error: 'busy', id: '20261215T120000Z-000001' })).toBe('20261215T120000Z-000001');
    expect(activeRunIdFromBody({ id: 42 })).toBeNull();
    expect(activeRunIdFromBody({ id: '../etc/passwd' })).toBeNull();
    expect(activeRunIdFromBody(null)).toBeNull();
    expect(parseRunId('a b')).toBeNull();
  });

  it("labels a run's own request mode, not the workspace selector", () => {
    expect(runModeLabel('mode2')).toContain('Mode 2');
    expect(runModeLabel('A2')).toContain('A2');
    expect(runModeLabel(undefined)).toBe('Mode not read yet');
  });
});
