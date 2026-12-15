import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { ChatBubbleIcon, DashboardIcon, ReloadIcon } from '@radix-ui/react-icons';
import { AppPanel } from './features/app/AppPanel';
import { AdminPanel } from './features/admin/AdminPanel';
import { apiRequest, getOperatorSession, type RequestScope } from './lib/http';
import { isId, MODE_LABELS, type Mode, type User } from './lib/models';
import { WorkspaceProvider } from './lib/workspace';
import { ErrorState, LoadingRows } from './components/ui';

function ConnectIdentity({ isMock, onConnect }: { isMock: boolean; onConnect: (id: string) => void }) {
  const [id, setId] = useState('');
  const [error, setError] = useState('');
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!isId(id)) { setError('Enter a positive decimal user ID within the signed 64-bit range.'); return; }
    onConnect(id);
  }
  return <section className="identity-screen">
    <div className="identity-copy"><span className="section-label">Demo identity</span>
      <h1>Choose your workspace identity.</h1>
      <p>Use an existing seeded user. IDs stay strings; this header selects a demo player, not an authenticated account.</p>
    </div>
    <form className="identity-form panel" onSubmit={submit}>
      <label className="field">User ID<input autoComplete="off" inputMode="numeric" value={id} onChange={event => { setId(event.target.value); setError(''); }} placeholder="1789000000000000011" /></label>
      {error && <p className="field-error" role="alert">{error}</p>}
      <button className="button" type="submit">Open workspace</button>
      {isMock && <div className="fixture-choices"><p className="muted">Or use an explicitly synthetic draft fixture:</p>
        <button type="button" className="button secondary" onClick={() => onConnect('1789000000000000011')}>Use Faker fixture</button>
        <button type="button" className="button secondary" onClick={() => onConnect('1789000000000000021')}>Use Chovy fixture</button>
      </div>}
    </form>
  </section>;
}

export function App({ isMock }: { isMock: boolean }) {
  const queryClient = useQueryClient();
  const [userId, setUserId] = useState('');
  const [selectedMode, setSelectedMode] = useState<Mode | null>(null);
  const [sessionRevision, setSessionRevision] = useState(0);
  const session = useQuery({ queryKey: ['operator-session'], queryFn: ({ signal }) => getOperatorSession(signal), staleTime: 60_000, retry: false });
  const configuredModes = session.data?.configured_api_modes ?? [];
  const mode = selectedMode ?? (configuredModes.includes('2') ? '2' : configuredModes[0] ?? null);
  const modeAvailable = mode !== null && configuredModes.includes(mode);
  const scope: RequestScope | null = session.data && userId && modeAvailable
    ? { userId, mode, csrfToken: session.data.csrf_token } : null;
  const currentUser = useQuery({
    queryKey: ['identity', userId],
    queryFn: ({ signal }) => apiRequest<User>(scope!, '/me', { signal }),
    enabled: scope !== null,
    retry: false,
  });

  async function changeScope(change: () => void) {
    await queryClient.cancelQueries({ queryKey: ['scope'] });
    queryClient.removeQueries({ queryKey: ['scope'] });
    change();
  }
  function setMode(next: Mode) { void changeScope(() => setSelectedMode(next)); }
  function changeUser() { void changeScope(() => setUserId('')); }
  async function refreshSession() {
    const result = await session.refetch();
    if (result.isSuccess) setSessionRevision(value => value + 1);
  }
  useEffect(() => {
    if (sessionRevision === 0) return;
    void queryClient.cancelQueries({ queryKey: ['scope'] }).then(() => queryClient.invalidateQueries({ queryKey: ['scope'] }));
  }, [queryClient, sessionRevision]);

  return <div className="application">
    <header className="topbar">
      <NavLink to="/app" className="brand"><span className="brand-mark mono">DB</span><span>Discord-lite<small>DBMS lab</small></span></NavLink>
      <nav className="primary-nav" aria-label="Main navigation">
        <NavLink to="/app"><ChatBubbleIcon /><span>Workspace</span></NavLink>
        <NavLink to="/admin"><DashboardIcon /><span>Benchmark console</span></NavLink>
      </nav>
      <div className="workspace-controls">
        <label className="mode-control"><span className="sr-only">Request mode</span>
          <select aria-label="Request mode" value={mode ?? ''} onChange={event => setMode(event.target.value as Mode)} disabled={!session.data || configuredModes.length === 0}>
            {mode !== null && !modeAvailable && <option value={mode} disabled>Selected mode unavailable</option>}
            {!mode && <option value="">No mode configured</option>}
            {configuredModes.map(value => <option key={value} value={value}>{MODE_LABELS[value]}</option>)}
          </select>
        </label>
        <button className="topbar-button" type="button" onClick={() => void refreshSession()} aria-label="Refresh operator session" title="Refresh operator session"><ReloadIcon /></button>
        {userId && <button className="topbar-button change-user" type="button" onClick={changeUser}>Change user</button>}
      </div>
    </header>
    <div className="draft-banner" role="status"><strong>Draft-contract {isMock ? 'mock' : 'client'}</strong><span>{isMock ? 'Synthetic data, plans and metrics only. No real load test or security protocol.' : 'Operator gateway required. Mock data is never enabled automatically.'}</span></div>
    {session.isPending ? <div className="bootstrap-state"><LoadingRows label="Loading operator session" /></div>
      : session.isError ? <div className="bootstrap-state"><h1>Operator session unavailable</h1><p className="muted">This client requires the same-origin operator gateway. For the authorized synthetic demo, start <code>npm run dev:mock</code>.</p><ErrorState error={session.error} onRetry={() => void refreshSession()} /></div>
      : !userId ? <ConnectIdentity isMock={isMock} onConnect={id => void changeScope(() => setUserId(id))} />
      : !modeAvailable ? <div className="bootstrap-state"><h1>Choose a configured mode</h1><p>The selected mode is not enabled by this operator session. Select another explicitly; no request has been retried in a different mode.</p></div>
      : currentUser.isPending ? <div className="bootstrap-state"><LoadingRows label="Resolving demo user" /></div>
      : currentUser.isError ? <div className="bootstrap-state"><ErrorState error={currentUser.error} title="Could not select this demo user" onRetry={() => void currentUser.refetch()} /><button className="button secondary" onClick={changeUser}>Choose another user</button></div>
      : currentUser.data && scope ? <WorkspaceProvider value={{ scope, user: currentUser.data.data, configuredModes, isMock, setMode, changeUser, refreshSession: () => void refreshSession() }}>
          <Routes>
            <Route path="/" element={<Navigate to="/app" replace />} />
            <Route path="/app" element={<AppPanel />} />
            <Route path="/app/servers/:serverId" element={<AppPanel />} />
            <Route path="/app/servers/:serverId/channels/:channelId" element={<AppPanel />} />
            <Route path="/admin" element={<AdminPanel />} />
            <Route path="*" element={<div className="bootstrap-state"><h1>Page not found</h1><NavLink to="/app">Open workspace</NavLink></div>} />
          </Routes>
        </WorkspaceProvider> : null}
  </div>;
}
