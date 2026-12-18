import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { ChatBubbleIcon } from '@radix-ui/react-icons';
import { AppPanel } from './features/app/AppPanel';
import { AdminPanel } from './features/admin/AdminPanel';
import { MonitoringPage } from './features/monitoring/MonitoringPage';
import { apiRequest, getOperatorSession, type RequestScope } from './lib/http';
import { isId, type Mode, type User } from './lib/models';
import { WorkspaceProvider } from './lib/workspace';
import { ErrorState, LoadingRows } from './components/ui';
import { SettingsButton, SettingsDialog } from './components/SettingsDialog';
import { usePreferences } from './lib/preferences';
import { colors, ui } from './lib/styles';

function ConnectIdentity({ isMock, onConnect }: { isMock: boolean; onConnect: (id: string) => void }) {
  const [id, setId] = useState('');
  const [error, setError] = useState('');
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!isId(id)) { setError('Enter a positive decimal user ID within the signed 64-bit range.'); return; }
    onConnect(id);
  }
  return <section className="mx-auto min-h-dvh max-w-[440px] px-5 pt-[12dvh] pb-10 max-[600px]:pt-[8dvh]">
    <div className="text-center"><span className="mx-auto grid size-[52px] place-items-center rounded-2xl bg-[#5865f2] text-white [&_svg]:size-7"><ChatBubbleIcon /></span>
      <h1 className={`mt-4 mb-2 text-[26px] ${colors.ink}`}>Welcome back.</h1>
      <p className={`mb-7 ${colors.muted}`}>Choose a player to open their servers.</p>
    </div>
    <form className={`rounded-lg border p-6 ${colors.sidebar} ${colors.border}`} onSubmit={submit}>
      <label className={ui.field}>User ID<input className={ui.control} autoComplete="off" inputMode="numeric" value={id} onChange={event => { setId(event.target.value); setError(''); }} placeholder="1789000000000000011" /></label>
      {error && <p className={ui.fieldError} role="alert">{error}</p>}
      <button className={`${ui.button} mt-[18px] w-full`} type="submit">Open workspace</button>
      {isMock && <div className={`mt-5 flex gap-2.5 border-t pt-4 ${colors.border}`}>
        <button type="button" className={`${ui.secondaryButton} flex-1`} aria-label="Use Faker fixture" onClick={() => onConnect('1789000000000000011')}>Faker</button>
        <button type="button" className={`${ui.secondaryButton} flex-1`} aria-label="Use Chovy fixture" onClick={() => onConnect('1789000000000000021')}>Chovy</button>
      </div>}
    </form>
  </section>;
}

export function App({ isMock }: { isMock: boolean }) {
  // Monitoring needs no operator session or demo identity, so it can be shared as a link.
  return <Routes>
    <Route path="/admin/metrics" element={<MonitoringPage isMock={isMock} />} />
    <Route path="*" element={<Workspace isMock={isMock} />} />
  </Routes>;
}

function Workspace({ isMock }: { isMock: boolean }) {
  const queryClient = useQueryClient();
  const { openSettings } = usePreferences();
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

  return <div className={`min-h-dvh ${colors.surface}`}>
    <SettingsDialog user={userId ? currentUser.data?.data ?? null : null} isMock={isMock} mode={mode} configuredModes={configuredModes}
      sessionState={session.isPending ? 'loading' : session.isError ? 'offline' : 'online'}
      onModeChange={setMode} onChangeUser={changeUser} onRefreshSession={() => void refreshSession()} />
    {(!userId || session.isError || !modeAvailable || currentUser.isError) && <div className="fixed right-5 bottom-5"><SettingsButton /></div>}
    {session.isPending ? <div className={ui.bootstrap}><LoadingRows label="Loading operator session" /></div>
      : session.isError ? <div className={ui.bootstrap}><h1 className={colors.ink}>Operator session unavailable</h1><p className={colors.muted}>The operator gateway could not be reached. Check Connection in settings, then try again.</p><ErrorState error={session.error} onRetry={() => void refreshSession()} /></div>
      : !userId ? <ConnectIdentity isMock={isMock} onConnect={id => void changeScope(() => setUserId(id))} />
      : !modeAvailable ? <div className={ui.bootstrap}><h1 className={colors.ink}>Choose a configured mode</h1><p>The selected mode is not enabled by this operator session.</p><button className={`${ui.button} mt-5`} onClick={() => openSettings('operator')}>Open DBMS controls</button></div>
      : currentUser.isPending ? <div className={ui.bootstrap}><LoadingRows label="Opening your workspace" /></div>
      : currentUser.isError ? <div className={ui.bootstrap}><ErrorState error={currentUser.error} title="Could not select this player" onRetry={() => void currentUser.refetch()} /><button className={`${ui.secondaryButton} mt-5`} onClick={changeUser}>Choose another user</button></div>
      : currentUser.data && scope ? <WorkspaceProvider value={{ scope, user: currentUser.data.data, configuredModes, isMock, setMode, changeUser, refreshSession: () => void refreshSession() }}>
          <Routes>
            <Route path="/" element={<Navigate to="/app" replace />} />
            <Route path="/app" element={<AppPanel />} />
            <Route path="/app/servers/:serverId" element={<AppPanel />} />
            <Route path="/app/servers/:serverId/channels/:channelId" element={<AppPanel />} />
            <Route path="/admin" element={<AdminPanel />} />
            <Route path="*" element={<div className={ui.bootstrap}><h1 className={colors.ink}>Page not found</h1><NavLink className={`${colors.accentText} hover:underline`} to="/app">Open workspace</NavLink></div>} />
          </Routes>
        </WorkspaceProvider> : null}
  </div>;
}
