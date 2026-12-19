import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchRequest, MatchResult, RankedPlayer } from '../../lib/models';
import type * as MatchPlay from './matchPlay';
import { PREFERENCES_KEY, PreferencesProvider } from '../../lib/preferences';
import { WorkspaceProvider } from '../../lib/workspace';
import { MatchSimulator } from './MatchSimulator';
import { loadAttempt, resetAttempts } from './matchAttempts';

const timing = vi.hoisted(() => ({ stepMs: 5 }));
vi.mock('./matchPlay', async importOriginal => {
  const actual = await importOriginal<typeof MatchPlay>();
  return { ...actual, get STEP_MS() { return timing.stepMs; } };
});

const serverId = '1789000000000000001';
const players: RankedPlayer[] = Array.from({ length: 10 }, (_, index) => ({ id: (1789000000000000011n + BigInt(index)).toString(), name: `Player ${index + 1}`, rank: index + 1, mmr: 2000 - index }));

function resultFor(body: MatchRequest): MatchResult {
  return {
    id: '1789234567890139001', server_id: serverId, created_at: '2026-12-13T15:04:05Z',
    players: body.teams.flatMap((team, index) => team.map(id => ({
      user_id: id, team: (index + 1) as 1 | 2, mmr_before: 2000, mmr_after: index + 1 === body.winner ? 2016 : 1984,
    }))),
    summary_message: { id: '1789234567890129001', channel_id: '1789000000000000031', content: 'summary', created_at: '2026-12-13T15:04:05Z', author: players[0] },
  };
}

function committed(init: RequestInit | undefined) {
  return new Response(JSON.stringify(resultFor(JSON.parse(String(init?.body)) as MatchRequest)), { status: 201, headers: { 'content-type': 'application/json' } });
}

function mount({ isMock = true }: { isMock?: boolean } = {}) {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const value = {
    scope: { userId: players[0].id, mode: '2' as const, csrfToken: 'x'.repeat(43) },
    user: { id: players[0].id, name: 'Player 1' }, configuredModes: ['2' as const], isMock,
    setMode: () => undefined, changeUser: () => undefined, refreshSession: () => undefined,
  };
  const view = render(<QueryClientProvider client={client}><PreferencesProvider><WorkspaceProvider value={value}>
    <MatchSimulator serverId={serverId} serverName="LCK community" players={players} disabled={false} />
  </WorkspaceProvider></PreferencesProvider></QueryClientProvider>);
  return { ...view, invalidate };
}

const teamNames = (team: 1 | 2) => within(screen.getByRole('region', { name: `Team ${team}` })).getAllByRole('listitem').map(item => item.lastElementChild?.textContent);

beforeEach(() => {
  resetAttempts();
  localStorage.clear();
  timing.stepMs = 5;
  // 0.99 keeps a shuffle in its original order and draws Team 2 as the winner.
  vi.spyOn(Math, 'random').mockReturnValue(0.99);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Play match in the local demo', () => {
  it('keeps one logical match when Skip preview is activated twice before the UI rerenders', async () => {
    timing.stepMs = 60_000;
    const pending = Promise.withResolvers<Response>();
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) => pending.promise);
    vi.stubGlobal('fetch', fetchMock);
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Play match' }));
    await user.click(screen.getByRole('button', { name: 'Shuffle teams' }));
    await user.click(screen.getByRole('button', { name: 'Start match' }));
    const skip = screen.getByRole('button', { name: 'Skip preview' });
    act(() => { fireEvent.click(skip); fireEvent.click(skip); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for the server');
    expect(screen.queryByText(/Match committed/)).not.toBeInTheDocument();
    pending.resolve(committed(fetchMock.mock.calls[0][1]));
    expect(await screen.findByText('Team 2 won · Match committed')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not double-post a motion-free start before React can disable the control', async () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ theme: 'dark', motionEnabled: false, messageFontSize: 16 }));
    const pending = Promise.withResolvers<Response>();
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) => pending.promise);
    vi.stubGlobal('fetch', fetchMock);
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Play match' }));
    await user.click(screen.getByRole('button', { name: 'Shuffle teams' }));
    const start = screen.getByRole('button', { name: 'Start match' });
    act(() => { fireEvent.click(start); fireEvent.click(start); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    pending.resolve(committed(fetchMock.mock.calls[0][1]));
    expect(await screen.findByText('Team 2 won · Match committed')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('previews the draw without sending anything, and cancelling leaves nothing committed', async () => {
    timing.stepMs = 60_000;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { invalidate } = mount();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Play match' }));
    expect(screen.getByRole('button', { name: 'Start match' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Shuffle teams' }));
    expect(teamNames(1)).toEqual(['Player 1', 'Player 2', 'Player 3', 'Player 4', 'Player 5']);
    await user.click(screen.getByRole('button', { name: 'Start match' }));

    expect(screen.getByRole('progressbar', { name: 'Preview progress' })).toHaveAttribute('aria-valuenow', '0');
    expect(screen.getByText('Preview · not recorded')).toBeInTheDocument();
    expect(screen.queryByText(/Match committed/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start match' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start match' })).toBeEnabled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(loadAttempt(players[0].id, serverId)).toBeNull();
  });

  it('commits the drawn winner only after the server answers, retrying an ambiguous failure with the same key and body', async () => {
    timing.stepMs = 60_000;
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementationOnce((_url: string, init?: RequestInit) => Promise.resolve(committed(init)));
    vi.stubGlobal('fetch', fetchMock);
    const { invalidate } = mount();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Play match' }));
    await user.click(screen.getByRole('button', { name: 'Shuffle teams' }));
    await user.click(screen.getByRole('button', { name: 'Start match' }));

    await user.click(screen.getByRole('button', { name: 'Skip preview' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The server did not confirm this match');
    expect(screen.getByText(/Discarding forgets this key/)).toBeInTheDocument();
    expect(screen.queryByText(/Match committed/)).not.toBeInTheDocument();
    expect(invalidate).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Retry same match' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Team 2 won · Match committed'));
    expect(invalidate).toHaveBeenCalled();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [first, second] = fetchMock.mock.calls.map(([, init]) => init as RequestInit);
    expect(new Headers(second.headers).get('Idempotency-Key')).toBe(new Headers(first.headers).get('Idempotency-Key'));
    expect(second.body).toBe(first.body);
    const body = JSON.parse(String(first.body)) as MatchRequest;
    expect(body.winner).toBe(2);
    expect(body.teams.flat()).toHaveLength(10);
    expect(new Set(body.teams.flat()).size).toBe(10);
  });

  it.each([401, 403])('retains an unconfirmed match through a %i retry rejection until the original key resolves', async status => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Operator session rejected this retry.' }), { status, headers: { 'content-type': 'application/json' } }))
      .mockImplementationOnce((_url: string, init?: RequestInit) => Promise.resolve(committed(init)));
    vi.stubGlobal('fetch', fetchMock);
    const { invalidate } = mount({ isMock: false });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Play match' }));
    await user.click(screen.getByRole('button', { name: 'Fill from top ten' }));
    await user.click(screen.getByRole('radio', { name: 'Team 1' }));
    await user.click(screen.getByRole('button', { name: 'Record result' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('may have been committed');
    const original = loadAttempt(players[0].id, serverId)!;

    await user.click(screen.getByRole('button', { name: 'Retry same match' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Operator session rejected this retry.');
    expect(screen.getByRole('alert')).toHaveTextContent('may have been committed');
    expect(loadAttempt(players[0].id, serverId)).toMatchObject({ key: original.key, body: original.body, status: 'unresolved' });
    expect(screen.queryByRole('button', { name: 'Record result' })).not.toBeInTheDocument();
    expect(invalidate).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Retry same match' }));
    expect(await screen.findByText('Team 1 won · Match committed')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchMock.mock.calls) {
      expect(new Headers((init as RequestInit).headers).get('Idempotency-Key')).toBe(original.key);
      expect(JSON.parse(String((init as RequestInit).body))).toEqual(original.body);
    }
    expect(loadAttempt(players[0].id, serverId)).toBeNull();
    expect(invalidate).toHaveBeenCalled();
  });

  it('skips the preview and its delays when motion is off, while the request and commit still work', async () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ theme: 'dark', motionEnabled: false, messageFontSize: 16 }));
    timing.stepMs = 60_000;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => Promise.resolve(committed(init)));
    vi.stubGlobal('fetch', fetchMock);
    const { invalidate } = mount();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Play match' }));
    await user.click(screen.getByRole('button', { name: 'Shuffle teams' }));
    await user.click(screen.getByRole('button', { name: 'Start match' }));

    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(await screen.findByText('Team 2 won · Match committed')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalled();
  });

  it('never sends when the panel unmounts during the preview', async () => {
    vi.useFakeTimers();
    timing.stepMs = 20;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { unmount } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Play match' }));
    fireEvent.click(screen.getByRole('button', { name: 'Shuffle teams' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start match' }));
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    unmount();
    await vi.advanceTimersByTimeAsync(20 * 25);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(loadAttempt(players[0].id, serverId)).toBeNull();
  });

  it('shows a definitive rejection as nothing committed, forgets the key and lets the lineup be sent again', async () => {
    timing.stepMs = 60_000;
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Players must be ranked members.' }), { status: 422, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const { invalidate } = mount();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Play match' }));
    await user.click(screen.getByRole('button', { name: 'Shuffle teams' }));
    await user.click(screen.getByRole('button', { name: 'Start match' }));

    await user.click(screen.getByRole('button', { name: 'Skip preview' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('nothing was committed');
    expect(screen.getByRole('alert')).toHaveTextContent('Players must be ranked members.');
    expect(screen.queryByRole('button', { name: 'Retry same match' })).not.toBeInTheDocument();
    expect(loadAttempt(players[0].id, serverId)).toBeNull();
    expect(invalidate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Start match' })).toBeEnabled();
  });
});

describe('Play match against the real server', () => {
  it('offers no shuffle or random winner and sends exactly the explicit teams and winner', async () => {
    vi.mocked(Math.random).mockReturnValue(0.01);
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => Promise.resolve(committed(init)));
    vi.stubGlobal('fetch', fetchMock);
    mount({ isMock: false });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Play match' }));
    expect(screen.queryByRole('button', { name: 'Shuffle teams' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Random' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Fill from top ten' }));
    // A full lineup is not enough: the operator must report the winner.
    expect(screen.getByRole('button', { name: 'Record result' })).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: 'Team 2' }));
    await user.click(screen.getByRole('button', { name: 'Record result' }));

    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(await screen.findByText('Team 2 won · Match committed')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as MatchRequest;
    expect(body.winner).toBe(2);
    expect(body.teams[0]).toEqual([players[0], players[3], players[4], players[7], players[8]].map(player => player.id));
  });

  it('waits on a slow request without announcing a win or refreshing ranks', async () => {
    const pending = Promise.withResolvers<Response>();
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) => pending.promise);
    vi.stubGlobal('fetch', fetchMock);
    const { invalidate } = mount({ isMock: false });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Play match' }));
    await user.click(screen.getByRole('button', { name: 'Fill from top ten' }));
    await user.click(screen.getByRole('radio', { name: 'Team 1' }));
    await user.click(screen.getByRole('button', { name: 'Record result' }));

    expect(screen.getByRole('status')).toHaveTextContent('Waiting for the server');
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByText(/won/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record result' })).not.toBeInTheDocument();
    expect(invalidate).not.toHaveBeenCalled();

    pending.resolve(committed(fetchMock.mock.calls[0][1]));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Team 1 won · Match committed'));
    expect(invalidate).toHaveBeenCalled();
  });

  it('keeps an unfinished request recoverable after the panel unmounts', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.withResolvers<Response>().promise));
    const first = mount({ isMock: false });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Play match' }));
    await user.click(screen.getByRole('button', { name: 'Fill from top ten' }));
    await user.click(screen.getByRole('radio', { name: 'Team 1' }));
    await user.click(screen.getByRole('button', { name: 'Record result' }));
    first.unmount();

    const retained = loadAttempt(players[0].id, serverId);
    expect(retained?.status).toBe('unresolved');

    const fetchMock = vi.fn((_url: string, init?: RequestInit) => Promise.resolve(committed(init)));
    vi.stubGlobal('fetch', fetchMock);
    mount({ isMock: false });
    await user.click(screen.getByRole('button', { name: 'Play match' }));
    expect(screen.getByRole('alert')).toHaveTextContent('may have been committed');
    await user.click(screen.getByRole('button', { name: 'Retry same match' }));
    expect(await screen.findByText('Team 1 won · Match committed')).toBeInTheDocument();
    expect(new Headers((fetchMock.mock.calls[0][1] as RequestInit).headers).get('Idempotency-Key')).toBe(retained?.key);
    expect(loadAttempt(players[0].id, serverId)).toBeNull();
  });
});
