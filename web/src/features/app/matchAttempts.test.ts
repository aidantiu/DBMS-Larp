import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '../../lib/http';
import { buildMatchRequest, clearAttempt, isDefinitiveFailure, loadAttempt, newIdempotencyKey, resetAttempts, saveAttempt, startAttempt, topTenTeams } from './matchAttempts';

const server = '1789000000000000001';
const ids = Array.from({ length: 12 }, (_, index) => (1789000000000000011n + BigInt(index)).toString());

beforeEach(resetAttempts);

describe('match composition', () => {
  it('requires two distinct five-player teams and a winner, keeping IDs as strings', () => {
    const teams = topTenTeams(ids);
    expect(buildMatchRequest(server, ids, teams, null)).toEqual({ ok: false, problems: ['Choose the winning team.'] });
    const built = buildMatchRequest(server, ids, teams, 2);
    if (!built.ok) throw new Error('expected a valid match');
    expect(new Set(built.body.teams.flat()).size).toBe(10);
    expect(built.body.teams.every(team => team.length === 5 && team.every(id => typeof id === 'string'))).toBe(true);
    const short = buildMatchRequest(server, ids, { ...teams, [ids[0]]: undefined as never }, 1);
    expect(short.ok).toBe(false);
  });
});

describe('match retry state', () => {
  it('retains the key and body for a manual retry and forgets them after success', () => {
    const body = { server_id: server, teams: [ids.slice(0, 5), ids.slice(5, 10)], winner: 1 as const };
    const attempt = startAttempt(ids[0], '2', body);
    saveAttempt({ ...attempt, status: 'unresolved', message: 'network' });
    const retained = loadAttempt(ids[0], server);
    expect(retained).toMatchObject({ key: attempt.key, body, status: 'unresolved' });
    expect(loadAttempt(ids[1], server)).toBeNull();
    clearAttempt(attempt);
    expect(loadAttempt(ids[0], server)).toBeNull();
  });

  it('treats an attempt left in flight by a remount as unresolved, not new', () => {
    const attempt = startAttempt(ids[0], '2', { server_id: server, teams: [ids.slice(0, 5), ids.slice(5, 10)], winner: 2 });
    expect(loadAttempt(ids[0], server)).toMatchObject({ key: attempt.key, status: 'unresolved' });
  });

  it('only discards the key after a definite rejection', () => {
    expect(isDefinitiveFailure(new ApiError(400, 'bad'))).toBe(true);
    expect(isDefinitiveFailure(new ApiError(409, 'key reused for a different payload'))).toBe(true);
    expect(isDefinitiveFailure(new ApiError(503, 'down'))).toBe(false);
    expect(isDefinitiveFailure(new TypeError('Failed to fetch'))).toBe(false);
    expect(newIdempotencyKey()).not.toBe(newIdempotencyKey());
  });
});
