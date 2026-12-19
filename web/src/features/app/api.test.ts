import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { Message, MessagePage } from '../../lib/models';
import { chronologicalMessages, messagesPath, nextHistoryParam, PaginationError, parseMatchSummary, restoreLatestMessages, validateMessagePage, type MessageHistory } from './api';

const author = { id: '1789000000000000011', name: 'Faker', rank: 1, mmr: 2000 };
const message = (id: string): Message => ({ id, channel_id: '1789000000000000030', content: id, created_at: '2026-12-13T15:04:05Z', author });
const page = (ids: string[], extra: Partial<MessagePage> = {}): MessagePage => ({ messages: ids.map(message), has_more: false, next_before: null, next_page: null, ...extra });

describe('message history', () => {
  it('shows newest-first pages oldest to newest and drops OFFSET overlap', () => {
    const merged = chronologicalMessages([page(['9223372036854775807', '9223372036854775806']), page(['9223372036854775806', '9223372036854775805'])]);
    expect(merged.map(item => item.id)).toEqual(['9223372036854775805', '9223372036854775806', '9223372036854775807']);
  });

  it('keeps cursors as exact strings and uses the pagination form for the mode', () => {
    expect(messagesPath('1789000000000000030', 'A3', { kind: 'before', before: '9223372036854775807' })).toContain('before=9223372036854775807');
    expect(messagesPath('1789000000000000030', 'A1b', { kind: 'page', page: 3 })).toContain('page=3');
    expect(() => messagesPath('1789000000000000030', 'A1b', { kind: 'before', before: '9' })).toThrow(PaginationError);
    expect(() => messagesPath('1789000000000000030', 'A3', { kind: 'page', page: 2 })).toThrow(PaginationError);
    expect(messagesPath('1789000000000000030', '2', { kind: 'latest' })).not.toMatch(/before|page=/);
  });

  it('rejects continuation metadata that cannot advance', () => {
    expect(() => validateMessagePage(page(['2'], { has_more: true }), 'A3', { kind: 'latest' })).toThrow(PaginationError);
    expect(() => validateMessagePage(page(['2'], { has_more: true, next_before: '1789000000000000100' }), 'A3', { kind: 'before', before: '1789000000000000100' })).toThrow(PaginationError);
    expect(() => validateMessagePage(page(['2'], { has_more: true, next_page: 1 }), 'A1b', { kind: 'latest' })).toThrow(PaginationError);
    expect(() => validateMessagePage(page(['2'], { has_more: true, next_page: 2 }), 'A1b', { kind: 'latest' })).not.toThrow();
    expect(nextHistoryParam(page(['2'], { has_more: true, next_before: '1789000000000000002' }), 'A3')).toEqual({ kind: 'before', before: '1789000000000000002' });
    expect(nextHistoryParam(page(['2']), 'A3')).toBeUndefined();
  });

  it('drops older pages after a write so the latest page is read again', async () => {
    const client = new QueryClient();
    const key = ['scope', '1', '2', 'messages', 'c'];
    const response = (ids: string[]) => ({ data: page(ids), status: 200, timing: {}, queryTimeMs: null });
    client.setQueryData<MessageHistory>(key, { pages: [response(['3']), response(['2'])], pageParams: [{ kind: 'latest' }, { kind: 'before', before: '3' }] });
    await restoreLatestMessages(client, key);
    expect(client.getQueryData<MessageHistory>(key)?.pages).toHaveLength(1);
  });
});

describe('match ticker', () => {
  it('reads the winning team and its MMR gain from the #match-results summary', () => {
    expect(parseMatchSummary('Match 42: team 2 won. Team 1 -17 MMR, team 2 +17 MMR.')).toEqual({ matchId: '42', winner: 2, delta: 17 });
    expect(parseMatchSummary('Match 7: team 1 won. Team 1 +0 MMR, team 2 +0 MMR.')).toEqual({ matchId: '7', winner: 1, delta: 0 });
  });

  it('ignores chat that only looks like a summary', () => {
    expect(parseMatchSummary('gg wp everyone')).toBeNull();
    expect(parseMatchSummary('Match 42: team 3 won. Team 1 -17 MMR, team 2 +17 MMR.')).toBeNull();
    expect(parseMatchSummary('lol Match 42: team 1 won. Team 1 +17 MMR, team 2 -17 MMR.')).toBeNull();
  });
});
