import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RunConsole } from './RunConsole';

const scope = { userId: '1789000000000000011', mode: '2' as const, csrfToken: 'x'.repeat(43) };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function renderConsole() {
  return render(<MemoryRouter><RunConsole scope={scope} isMock /></MemoryRouter>);
}

afterEach(() => vi.restoreAllMocks());

describe('RunConsole start failures', () => {
  it('does not navigate or start observing after leaving during an unresolved POST', async () => {
    const pending = Promise.withResolvers<Response>();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockReturnValue(pending.promise);
    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/admin']}>
      <Link to="/app">Open workspace</Link>
      <Routes>
        <Route path="/admin" element={<RunConsole scope={scope} isMock />} />
        <Route path="/app" element={<h1>Workspace</h1>} />
      </Routes>
    </MemoryRouter>);
    await user.click(screen.getByRole('button', { name: 'Simulate load run' }));
    await user.click(screen.getByRole('link', { name: 'Open workspace' }));
    await act(async () => pending.resolve(json({ id: '20261215T120000Z-000008' }, 201)));
    expect(screen.getByRole('heading', { name: 'Workspace' })).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('offers to observe the active run after a 409 without posting again', async () => {
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url === '/runner/runs' && init?.method === 'POST') return json({ error: 'A synthetic run is already active.', id: '20261215T120000Z-000007' }, 409);
      if (url === '/runner/runs/20261215T120000Z-000007') {
        return json({ id: '20261215T120000Z-000007', status: 'passed', started_at: '2026-12-15T12:00:00Z', finished_at: '2026-12-15T12:00:02Z',
          request: { preset: 'chat-flood', mode_or_step: 'mode1', rate_ladder: [100], duration: '5s' }, summary: { synthetic: true } });
      }
      throw new Error(`unexpected ${url}`);
    });
    const user = userEvent.setup();
    renderConsole();
    await user.click(screen.getByRole('button', { name: 'Simulate load run' }));
    expect(await screen.findByText('A run is already active.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Observe existing run' }));
    expect(await screen.findByText(/Mode 1/)).toBeInTheDocument();
    expect(screen.getByText('passed')).toBeInTheDocument();
    expect(calls.filter(call => call.startsWith('POST'))).toHaveLength(1);
  });

  it('does not retry or claim failure when the start request is ambiguous', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const user = userEvent.setup();
    renderConsole();
    await user.click(screen.getByRole('button', { name: 'Simulate load run' }));
    expect(await screen.findByText('The start request did not finish cleanly.')).toBeInTheDocument();
    expect(screen.getByText(/It was not retried/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('blocks an invalid hold before any request is made', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const user = userEvent.setup();
    renderConsole();
    const hold = screen.getByLabelText('Hold per step');
    await user.clear(hold);
    await user.type(hold, '0s');
    await user.click(screen.getByRole('button', { name: 'Simulate load run' }));
    expect(await screen.findByText(/positive hold/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
