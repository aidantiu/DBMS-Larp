import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { apiRequest, type ApiResponse, type RequestScope } from '../../lib/http';
import { isId, usesOffset, type Channel, type Id, type MatchRequest, type MatchResult, type Message, type MessagePage, type Mode, type RankedPlayer, type Server, type ServerPage } from '../../lib/models';

export const HISTORY_PAGE_SIZE = 50;
export const SERVER_PAGE_SIZE = 50;
export const LEADERBOARD_LIMIT = 100;

/** How one history page is requested. IDs stay decimal strings end to end. */
export type HistoryParam =
  | { kind: 'latest' }
  | { kind: 'before'; before: Id }
  | { kind: 'page'; page: number };

export type MessageHistory = InfiniteData<ApiResponse<MessagePage>, HistoryParam>;

export class PaginationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaginationError';
  }
}

function compareIds(a: string, b: string): number {
  const left = BigInt(a);
  const right = BigInt(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

export function messagesPath(channelId: Id, mode: Mode, param: HistoryParam): string {
  const query = new URLSearchParams({ limit: String(HISTORY_PAGE_SIZE) });
  if (param.kind === 'before') {
    if (usesOffset(mode)) throw new PaginationError('This mode reads history with OFFSET page numbers, not a before cursor.');
    if (!isId(param.before)) throw new PaginationError('The history cursor is not a valid ID.');
    query.set('before', param.before);
  } else if (param.kind === 'page') {
    if (!usesOffset(mode)) throw new PaginationError('This mode reads history with a before cursor, not page numbers.');
    if (!Number.isInteger(param.page) || param.page < 2) throw new PaginationError('The history page number is invalid.');
    query.set('page', String(param.page));
  }
  return `/channels/${encodeURIComponent(channelId)}/messages?${query}`;
}

/** Rejects continuation metadata that would stall or loop history paging. */
export function validateMessagePage(page: MessagePage, mode: Mode, param: HistoryParam): void {
  if (!Array.isArray(page.messages)) throw new PaginationError('The history response did not contain a message list.');
  if (!page.has_more) return;
  if (usesOffset(mode)) {
    const current = param.kind === 'page' ? param.page : 1;
    if (typeof page.next_page !== 'number' || !Number.isInteger(page.next_page) || page.next_page <= current) {
      throw new PaginationError('The server reported older messages but sent no usable next page number.');
    }
    return;
  }
  const cursor = page.next_before;
  if (typeof cursor !== 'string' || !isId(cursor)) {
    throw new PaginationError('The server reported older messages but sent no usable before cursor.');
  }
  if (param.kind === 'before' && compareIds(cursor, param.before) >= 0) {
    throw new PaginationError('The history cursor did not move toward older messages.');
  }
}

export function nextHistoryParam(page: MessagePage, mode: Mode): HistoryParam | undefined {
  if (!page.has_more) return undefined;
  if (usesOffset(mode)) return typeof page.next_page === 'number' ? { kind: 'page', page: page.next_page } : undefined;
  return typeof page.next_before === 'string' ? { kind: 'before', before: page.next_before } : undefined;
}

export async function fetchMessagePage(scope: RequestScope, channelId: Id, param: HistoryParam, signal?: AbortSignal): Promise<ApiResponse<MessagePage>> {
  const response = await apiRequest<MessagePage>(scope, messagesPath(channelId, scope.mode, param), { signal });
  validateMessagePage(response.data, scope.mode, param);
  return response;
}

/**
 * Pages arrive newest first and OFFSET pages can overlap after new writes.
 * Keep the first (freshest) copy of each ID and return oldest to newest.
 */
export function chronologicalMessages(pages: readonly Pick<MessagePage, 'messages'>[]): Message[] {
  const seen = new Set<string>();
  const newestFirst: Message[] = [];
  for (const page of pages) {
    for (const message of page.messages) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      newestFirst.push(message);
    }
  }
  return newestFirst.reverse();
}

/** Drops older pages and refetches the latest one; used after writes that change the head of history. */
export function restoreLatestMessages(client: QueryClient, key: readonly unknown[]): Promise<void> {
  client.setQueriesData<MessageHistory>({ queryKey: key }, data =>
    data && data.pages.length > 1 ? { pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) } : data);
  return client.invalidateQueries({ queryKey: key });
}

export function mergeServers(pages: readonly ServerPage[]): Server[] {
  const seen = new Set<string>();
  const merged: Server[] = [];
  for (const page of pages) {
    for (const server of page.servers) {
      if (seen.has(server.id)) continue;
      seen.add(server.id);
      merged.push(server);
    }
  }
  return merged;
}

export async function fetchServerPage(scope: RequestScope, after: Id | null, signal?: AbortSignal): Promise<ApiResponse<ServerPage>> {
  const query = new URLSearchParams({ limit: String(SERVER_PAGE_SIZE) });
  if (after !== null) query.set('after', after);
  const response = await apiRequest<ServerPage>(scope, `/me/servers?${query}`, { signal });
  const { servers, next_after: next } = response.data;
  if (!Array.isArray(servers) || servers.some(server => !isId(server.id))) throw new PaginationError('The membership response contained an invalid server.');
  if (next !== null) {
    if (typeof next !== 'string' || !isId(next) || servers.length === 0 || (after !== null && compareIds(next, after) <= 0)) {
      throw new PaginationError('The membership cursor did not move forward.');
    }
  }
  return response;
}

export function defaultChannel(channels: readonly Channel[]): Channel | undefined {
  return channels.find(channel => channel.name === 'general') ?? channels[0];
}

export function fetchChannels(scope: RequestScope, serverId: Id, signal?: AbortSignal) {
  return apiRequest<{ channels: Channel[] }>(scope, `/servers/${encodeURIComponent(serverId)}/channels`, { signal });
}

export function sendMessage(scope: RequestScope, channelId: Id, content: string) {
  return apiRequest<Message>(scope, `/channels/${encodeURIComponent(channelId)}/messages`, { method: 'POST', body: { content } });
}

/** How often the open channel, leaderboard and match ticker re-read while live (about 1.7 requests/s in total). */
export const LIVE_CHANNEL_MS = 1500;
export const LIVE_BOARD_MS = 2000;

export const MATCH_RESULTS_CHANNEL = 'match-results';

/** The newest few messages of a channel, for the match ticker. */
export function fetchLatestMessages(scope: RequestScope, channelId: Id, limit: number, signal?: AbortSignal) {
  return apiRequest<MessagePage>(scope, `/channels/${encodeURIComponent(channelId)}/messages?limit=${limit}`, { signal });
}

export interface MatchSummary { matchId: string; winner: 1 | 2; delta: number }

/** Parses the API's #match-results summary (api/match/match.go); null for any other message. */
export function parseMatchSummary(content: string): MatchSummary | null {
  const match = /^Match (\d+): team ([12]) won\. Team 1 ([+-]\d+) MMR, team 2 ([+-]\d+) MMR\.$/.exec(content);
  if (!match) return null;
  const winner = match[2] === '1' ? 1 : 2;
  return { matchId: match[1], winner, delta: Math.abs(Number(winner === 1 ? match[3] : match[4])) };
}

export function fetchLeaderboard(scope: RequestScope, serverId: Id, signal?: AbortSignal) {
  return apiRequest<{ players: RankedPlayer[] }>(scope, `/servers/${encodeURIComponent(serverId)}/leaderboard?limit=${LEADERBOARD_LIMIT}`, { signal });
}

export function fetchRank(scope: RequestScope, serverId: Id, userId: Id, signal?: AbortSignal) {
  return apiRequest<RankedPlayer>(scope, `/servers/${encodeURIComponent(serverId)}/players/${encodeURIComponent(userId)}/rank`, { signal });
}

export function postMatch(scope: RequestScope, body: MatchRequest, idempotencyKey: string) {
  return apiRequest<MatchResult>(scope, '/matches', { method: 'POST', body, idempotencyKey });
}
