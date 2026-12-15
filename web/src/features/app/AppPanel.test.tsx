import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceProvider } from '../../lib/workspace';
import { AppPanel } from './AppPanel';

const scope = { userId: '1789000000000000011', mode: '2' as const, csrfToken: 'x'.repeat(43) };
const user = { id: scope.userId, name: 'Faker' };
const server = { id: '1789000000000000001', name: 'LCK community' };
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

function workspace(path = '/app') {
  return render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <WorkspaceProvider value={{ scope, user, configuredModes: ['2'], isMock: true, setMode: vi.fn(), changeUser: vi.fn(), refreshSession: vi.fn() }}>
      <Routes>
        <Route path="/app" element={<AppPanel />} />
        <Route path="/app/servers/:serverId" element={<AppPanel />} />
        <Route path="/app/servers/:serverId/channels/:channelId" element={<AppPanel />} />
      </Routes>
    </WorkspaceProvider>
  </QueryClientProvider></MemoryRouter>);
}

afterEach(() => vi.unstubAllGlobals());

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
