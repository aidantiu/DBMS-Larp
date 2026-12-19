import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PreferencesProvider, PREFERENCES_KEY } from '../../lib/preferences';
import { WorkspaceProvider } from '../../lib/workspace';
import { AppPanel } from './AppPanel';

const scope = { userId: '1789000000000000011', mode: '2' as const, csrfToken: 'x'.repeat(43) };
const user = { id: scope.userId, name: 'Faker' };
const server = { id: '1789000000000000001', name: 'LCK community' };
const channel = { id: '1789000000000000030', server_id: server.id, name: 'general', category: 'Text' };
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

function workspace(path = '/app', isMock = true) {
  return render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <PreferencesProvider>
      <WorkspaceProvider value={{ scope, user, configuredModes: ['2'], isMock, setMode: vi.fn(), changeUser: vi.fn(), refreshSession: vi.fn() }}>
        <Routes>
          <Route path="/app" element={<AppPanel />} />
          <Route path="/app/servers/:serverId" element={<AppPanel />} />
          <Route path="/app/servers/:serverId/channels/:channelId" element={<AppPanel />} />
        </Routes>
      </WorkspaceProvider>
    </PreferencesProvider>
  </QueryClientProvider></MemoryRouter>);
}

function stubChannelApi() {
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string) => {
    if (url.startsWith('/api/me/servers?')) return json({ servers: [server], next_after: null });
    if (url === `/api/servers/${server.id}/channels`) return json({ channels: [channel] });
    if (url === `/api/servers/${server.id}/players/${user.id}/rank`) return json({ ...user, rank: 1, mmr: 1873 });
    if (url.startsWith(`/api/channels/${channel.id}/messages?`)) return json({ messages: [], has_more: false, next_before: null, next_page: null });
    if (url.startsWith(`/api/servers/${server.id}/leaderboard`)) return json({ players: [] });
    throw new Error(`Unexpected request: ${url}`);
  }));
}

beforeEach(() => localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ theme: 'dark', motionEnabled: false, messageFontSize: 16 })));
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe('workspace empty metadata', () => {
  it('shows an empty membership state without inventing a server', async () => {
    const fetcher = vi.fn().mockResolvedValue(json({ servers: [], next_after: null }));
    vi.stubGlobal('fetch', fetcher);
    workspace();
    expect(await screen.findByRole('heading', { name: 'No server memberships' })).toBeVisible();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not manufacture a default channel when the selected server has none', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (url: string) => {
      if (url.startsWith('/api/me/servers?')) return json({ servers: [server], next_after: null });
      if (url === `/api/servers/${server.id}/channels`) return json({ channels: [] });
      if (url === `/api/servers/${server.id}/players/${user.id}/rank`) return json({ ...user, rank: 1, mmr: 1873 });
      throw new Error(`Unexpected request: ${url}`);
    }));
    workspace(`/app/servers/${server.id}`);
    expect(await screen.findByRole('heading', { name: 'No channels' })).toBeVisible();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});

describe('workspace chrome', () => {
  it('shows the profile and an honest connection state', async () => {
    stubChannelApi();
    workspace(`/app/servers/${server.id}/channels/${channel.id}`);
    const profile = await screen.findByRole('region', { name: 'Current user' });
    expect(await screen.findByText('Rank 1 · 1873 MMR')).toBeVisible();
    expect(profile).toHaveTextContent('Faker');
    expect(profile).toHaveTextContent('Local demo');
    expect(profile).not.toHaveTextContent(/VPC/i);
    expect(screen.queryByRole('button', { name: 'Change demo user' })).not.toBeInTheDocument();
    const credits = screen.getByLabelText('Data attribution', { selector: 'footer' });
    expect(credits.querySelector('a[href="https://oracleselixir.com/"]')).toHaveTextContent('Oracle’s Elixir');
    expect(credits.querySelector('a[href="https://lol.fandom.com/"]')).toHaveTextContent('Leaguepedia');

  });

  it('reports Gateway online outside the local demo', async () => {
    stubChannelApi();
    workspace(`/app/servers/${server.id}/channels/${channel.id}`, false);
    expect(await screen.findByText('Gateway online')).toBeVisible();
    expect(screen.queryByText('Local demo')).not.toBeInTheDocument();
  });

  it('uses icon-only Send and Leaderboard controls with accessible names', async () => {
    stubChannelApi();
    workspace(`/app/servers/${server.id}/channels/${channel.id}`);
    const send = await screen.findByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    expect(send.textContent).toBe('');
    const board = screen.getByRole('button', { name: 'Leaderboard' });
    expect(board).toHaveAttribute('title', 'Leaderboard');
    expect(board.textContent).toBe('');
  });

  it('collapses and expands a channel category from the keyboard', async () => {
    stubChannelApi();
    workspace(`/app/servers/${server.id}/channels/${channel.id}`);
    const toggle = await screen.findByRole('button', { name: 'Text' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: '# general' })).toBeVisible();

    toggle.focus();
    await userEvent.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => expect(screen.queryByRole('link', { name: '# general' })).not.toBeInTheDocument());

    await userEvent.keyboard(' ');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('link', { name: '# general' })).toBeVisible();
  });

  it('opens and closes mobile navigation with labelled controls and Escape', async () => {
    stubChannelApi();
    workspace(`/app/servers/${server.id}/channels/${channel.id}`);
    await screen.findByRole('heading', { name: '# general' });
    const open = await screen.findByRole('button', { name: 'Open servers and channels' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(open);
    expect(open).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Close servers and channels' })).toHaveFocus();

    await userEvent.keyboard('{Escape}');
    expect(open).toHaveAttribute('aria-expanded', 'false');
    expect(open).toHaveFocus();

    await userEvent.click(open);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    expect(open).toHaveFocus();
  });
});
