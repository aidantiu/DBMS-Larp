import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchResult, RankedPlayer } from '../../lib/models';
import { WorkspaceProvider } from '../../lib/workspace';
import { MatchSimulator } from './MatchSimulator';
import { resetAttempts } from './matchAttempts';

const serverId = '1789000000000000001';
const players: RankedPlayer[] = Array.from({ length: 10 }, (_, index) => ({ id: (1789000000000000011n + BigInt(index)).toString(), name: `Player ${index + 1}`, rank: index + 1, mmr: 2000 - index }));
const result: MatchResult = {
  id: '1789234567890139001', server_id: serverId, created_at: '2026-12-13T15:04:05Z',
  players: players.map((player, index) => ({ user_id: player.id, team: index % 2 === 0 ? 1 : 2, mmr_before: player.mmr, mmr_after: player.mmr + 16 })),
  summary_message: { id: '1789234567890129001', channel_id: '1789000000000000031', content: 'Team 1 won', created_at: '2026-12-13T15:04:05Z', author: players[0] },
};

beforeEach(resetAttempts);
afterEach(() => vi.unstubAllGlobals());

describe('MatchSimulator', () => {
  it('retries an ambiguous failure with the same Idempotency-Key and body', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(JSON.stringify(result), { status: 201, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    const value = {
      scope: { userId: players[0].id, mode: '2' as const, csrfToken: 'x'.repeat(43) },
      user: { id: players[0].id, name: 'Player 1' }, configuredModes: ['2' as const], isMock: true,
      setMode: () => undefined, changeUser: () => undefined, refreshSession: () => undefined,
    };
    render(<QueryClientProvider client={new QueryClient()}><WorkspaceProvider value={value}>
      <MatchSimulator serverId={serverId} serverName="LCK community" players={players} disabled={false} />
    </WorkspaceProvider></QueryClientProvider>);

    await user.click(screen.getByRole('button', { name: 'Simulate match' }));
    await user.click(screen.getByRole('button', { name: 'Fill from top ten' }));
    await user.click(screen.getByRole('radio', { name: 'Team 1' }));
    await user.click(screen.getByRole('button', { name: 'Submit match' }));
    await user.click(await screen.findByRole('button', { name: 'Retry same match' }));
    await waitFor(() => expect(screen.getByText(/Match committed/)).toBeInTheDocument());

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [first, second] = fetchMock.mock.calls.map(([, init]) => init as RequestInit);
    expect(new Headers(second.headers).get('Idempotency-Key')).toBe(new Headers(first.headers).get('Idempotency-Key'));
    expect(second.body).toBe(first.body);
    expect(JSON.parse(String(first.body)).teams.flat()).toHaveLength(10);
  });
});
