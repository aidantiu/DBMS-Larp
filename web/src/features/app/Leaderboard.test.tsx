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
const json = (players: RankedPlayer[]) => new Response(JSON.stringify({ players }), { headers: { 'content-type': 'application/json' } });

beforeEach(() => { resetAttempts(); localStorage.clear(); });
afterEach(() => vi.unstubAllGlobals());

describe('LeaderboardDrawer', () => {
  it('lists members by true rank and reorders them from the refreshed API result', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(json(board(['Faker', 1900], ['Chovy', 1890], ['Zeus', 1880])))
      .mockResolvedValueOnce(json(board(['Chovy', 1906], ['Faker', 1884], ['Zeus', 1880]))));
    render(<QueryClientProvider client={new QueryClient()}><PreferencesProvider>
      <WorkspaceProvider value={{ scope, user: { id: faker, name: 'Faker' }, configuredModes: ['2'], isMock: true, setMode: vi.fn(), changeUser: vi.fn(), refreshSession: vi.fn() }}>
        <LeaderboardDrawer server={server} open onClose={vi.fn()} />
      </WorkspaceProvider>
    </PreferencesProvider></QueryClientProvider>);
    const user = userEvent.setup();
    const list = async () => within(await screen.findByRole('list', { name: /players in LCK community/ })).getAllByRole('listitem');
    const order = (rows: HTMLElement[]) => rows.map(row => `${row.querySelector('.match-member-name')?.textContent}:${within(row).getByLabelText(/^Rank/).getAttribute('aria-label')}`);

    expect(order(await list())).toEqual(['FakerYou:Rank 1', 'Chovy:Rank 2', 'Zeus:Rank 3']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play match' })).toBeEnabled());

    await user.click(screen.getByRole('button', { name: 'Refresh leaderboard' }));
    await waitFor(async () => expect(order(await list())).toEqual(['Chovy:Rank 1', 'FakerYou:Rank 2', 'Zeus:Rank 3']));
  });
});
