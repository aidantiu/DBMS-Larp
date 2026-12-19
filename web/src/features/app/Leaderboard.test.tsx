import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RankedPlayer } from '../../lib/models';
import { PreferencesProvider } from '../../lib/preferences';
import { WorkspaceProvider } from '../../lib/workspace';
import { LeaderboardDrawer } from './Leaderboard';
import { resetAttempts } from './matchAttempts';

const server = { id: '1789000000000000001', name: 'LCK community' };
const faker = '1789000000000000020';
const scope = { userId: faker, mode: '2' as const, csrfToken: 'x'.repeat(43) };
const ids = { Faker: faker, Chovy: '1789000000000000021', Zeus: '1789000000000000022' };
const board = (...rows: [keyof typeof ids, number][]): RankedPlayer[] => rows.map(([name, mmr], index) => ({ id: ids[name], name, rank: index + 1, mmr }));
const respond = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const resultsChannel = '1789000000000000040';
const summary = (id: string, content: string) => ({ id, channel_id: resultsChannel, content, created_at: '2026-12-19T05:00:00Z', author: { id: ids.Chovy, name: 'Chovy', rank: 1, mmr: 1906 } });

/** Serves leaderboard reads in order; channels and the #match-results feed answer from fixed data. */
function stubApi(boards: RankedPlayer[][], ticker: ReturnType<typeof summary>[] = []) {
  let read = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/leaderboard')) return respond({ players: boards[Math.min(read++, boards.length - 1)] });
    if (url.includes('/channels?') || url.endsWith('/channels')) return respond({ channels: [{ id: resultsChannel, name: 'match-results', category: null }] });
    if (url.includes(`/channels/${resultsChannel}/messages`)) return respond({ messages: ticker, has_more: false, next_before: null, next_page: null });
    throw new Error(`unexpected ${url}`);
  }));
}

function renderDrawer() {
  render(<QueryClientProvider client={new QueryClient()}><PreferencesProvider>
    <WorkspaceProvider value={{ scope, user: { id: faker, name: 'Faker' }, configuredModes: ['2'], isMock: true, setMode: vi.fn(), changeUser: vi.fn(), refreshSession: vi.fn() }}>
      <LeaderboardDrawer server={server} open onClose={vi.fn()} />
    </WorkspaceProvider>
  </PreferencesProvider></QueryClientProvider>);
}

beforeEach(() => { resetAttempts(); localStorage.clear(); });
afterEach(() => vi.unstubAllGlobals());

describe('LeaderboardDrawer', () => {
  it('lists members by true rank and reorders them from the refreshed API result', async () => {
    stubApi([board(['Faker', 1900], ['Chovy', 1890], ['Zeus', 1880]), board(['Chovy', 1906], ['Faker', 1884], ['Zeus', 1880])]);
    renderDrawer();
    const user = userEvent.setup();
    const list = async () => within(await screen.findByRole('list', { name: /players in LCK community/ })).getAllByRole('listitem');
    const order = (rows: HTMLElement[]) => rows.map(row => `${row.querySelector('[data-player-name]')?.textContent}:${within(row).getByLabelText(/^Rank/).getAttribute('aria-label')}`);

    expect(order(await list())).toEqual(['FakerYou:Rank 1', 'Chovy:Rank 2', 'Zeus:Rank 3']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play match' })).toBeEnabled());

    await user.click(screen.getByRole('button', { name: 'Refresh leaderboard' }));
    await waitFor(async () => expect(order(await list())).toEqual(['Chovy:Rank 1', 'FakerYou:Rank 2', 'Zeus:Rank 3']));
    // The movement since the previous read is shown on the rows that changed, and only those.
    const [chovy, me, zeus] = await list();
    expect(chovy.textContent).toContain('+16');
    expect(chovy.textContent).toContain('▲1');
    expect(me.textContent).toContain('-16');
    expect(me.textContent).toContain('▼1');
    expect(zeus.textContent).not.toMatch(/[▲▼+]/);
  });

  it('shows recent #match-results summaries and skips other messages there', async () => {
    stubApi([board(['Faker', 1900])], [
      summary('1789000000000000052', 'Match 9: team 2 won. Team 1 -17 MMR, team 2 +17 MMR.'),
      summary('1789000000000000051', 'nice game all'),
    ]);
    renderDrawer();
    const ticker = await screen.findByRole('region', { name: 'Recent matches' });
    await waitFor(() => expect(within(ticker).getAllByRole('listitem')).toHaveLength(1));
    expect(within(ticker).getByRole('listitem').textContent).toContain("Chovy's team won+17");
  });
});
