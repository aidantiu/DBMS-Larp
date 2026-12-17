import { ApiError } from '../../lib/http';
import type { Id, MatchRequest, Mode } from '../../lib/models';

export type Team = 1 | 2;
export const TEAM_SIZE = 5;

/**
 * One attempted match. The key and body are fixed when the attempt starts and are
 * reused verbatim by every manual retry; Idempotency-Key identifies the match, not the mode.
 */
export interface MatchAttempt {
  key: string;
  userId: Id;
  mode: Mode;
  body: MatchRequest;
  status: 'sending' | 'unresolved';
  message: string;
}

const STORAGE_KEY = 'dbms:match-attempts:v1';

export function newIdempotencyKey(): string {
  // randomUUID needs a secure context; the tailnet demo may be served over plain HTTP.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `match-${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

function slot(userId: Id, serverId: Id): string {
  return `${userId}:${serverId}`;
}

function readAll(): Record<string, MatchAttempt> {
  try {
    const raw = globalThis.sessionStorage?.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) as Record<string, MatchAttempt> : {};
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, MatchAttempt>): void {
  try {
    globalThis.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Storage can be unavailable (private mode); the in-page retry state still works.
  }
}

/** The unresolved attempt for this user and server, surviving remounts, mode changes and reloads. */
export function loadAttempt(userId: Id, serverId: Id): MatchAttempt | null {
  const attempt = readAll()[slot(userId, serverId)];
  if (!attempt) return null;
  // A stored in-flight attempt has no live owner after a remount, mode change or reload.
  return attempt.status === 'sending'
    ? { ...attempt, status: 'unresolved', message: 'This match request was interrupted before a response arrived. It may have committed.' }
    : attempt;
}

export function saveAttempt(attempt: MatchAttempt): void {
  writeAll({ ...readAll(), [slot(attempt.userId, attempt.body.server_id)]: attempt });
}

export function clearAttempt(attempt: MatchAttempt): void {
  const all = readAll();
  const id = slot(attempt.userId, attempt.body.server_id);
  if (all[id]?.key === attempt.key) {
    delete all[id];
    writeAll(all);
  }
}

export function resetAttempts(): void {
  try { globalThis.sessionStorage?.removeItem(STORAGE_KEY); } catch { /* nothing retained */ }
}

export function startAttempt(userId: Id, mode: Mode, body: MatchRequest): MatchAttempt {
  const attempt: MatchAttempt = { key: newIdempotencyKey(), userId, mode, body, status: 'sending', message: '' };
  saveAttempt(attempt);
  return attempt;
}

const DEFINITIVE_STATUSES = new Set([400, 401, 403, 404, 409, 413, 422]);

/** A definitive rejection (409 = key reused for a different payload, nothing applied) means nothing committed; anything else may have, so the key is retained. */
export function isDefinitiveFailure(error: unknown): boolean {
  return error instanceof ApiError && DEFINITIVE_STATUSES.has(error.status);
}

export type BuiltMatch = { ok: true; body: MatchRequest } | { ok: false; problems: string[] };

/**
 * Builds the request in leaderboard order. One assignment per player means a player
 * can never be on both teams; counts and the winner are checked here.
 */
export function buildMatchRequest(serverId: Id, order: readonly Id[], assignment: Readonly<Record<Id, Team>>, winner: Team | null): BuiltMatch {
  const teams: [Id[], Id[]] = [[], []];
  for (const id of order) {
    const team = assignment[id];
    if (team) teams[team - 1].push(id);
  }
  const problems: string[] = [];
  teams.forEach((members, index) => {
    if (members.length !== TEAM_SIZE) problems.push(`Team ${index + 1} needs ${TEAM_SIZE} players (${members.length} selected).`);
  });
  if (winner === null) problems.push('Choose the winning team.');
  if (problems.length > 0 || winner === null) return { ok: false, problems };
  return { ok: true, body: { server_id: serverId, teams, winner } };
}

/** Snake-draft the top ten ranked players into two balanced teams. */
export function topTenTeams(order: readonly Id[]): Record<Id, Team> {
  const pattern: Team[] = [1, 2, 2, 1, 1, 2, 2, 1, 1, 2];
  return Object.fromEntries(order.slice(0, 10).map((id, index) => [id, pattern[index]]));
}
