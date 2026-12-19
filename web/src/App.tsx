import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { ChevronRightIcon, PlayIcon } from '@radix-ui/react-icons';
import { AppPanel } from './features/app/AppPanel';
import { AdminPanel } from './features/admin/AdminPanel';
import { AdminNavProvider } from './features/admin/AdminLayout';
import { MonitoringPage } from './features/monitoring/MonitoringPage';
import { DemoPage } from './features/demo/DemoPage';
import { apiRequest, getOperatorSession, type RequestScope } from './lib/http';
import { isId, type Mode, type User } from './lib/models';
import { WorkspaceProvider } from './lib/workspace';
import { Avatar } from './components/Avatar';
import { ErrorState, LoadingRows } from './components/ui';
import { SettingsButton, SettingsDialog } from './components/SettingsDialog';
import { usePreferences } from './lib/preferences';
import { colors, mono, transition, ui } from './lib/styles';

/** Seeded players that exist in the mock data; only offered when the draft-contract mock is running. */
const FIXTURES = [{ name: 'Faker', id: '1789000000000000011' }, { name: 'Chovy', id: '1789000000000000021' }] as const;
/** The demo operator on Host A's full synthetic seed (PR #61, seed 42); offered when talking to the real API. */
const HOST_A_PLAYERS = [{ name: 'Admin · HeraldCorki22594', id: '1058992109387784192' }] as const;

const pageTitle = `m-0 text-[20px] leading-7 font-semibold tracking-[0] ${colors.ink}`;
const pageIntro = `mt-1 mb-0 ${colors.muted}`;
const fixtureRow = `flex h-12 w-full items-center gap-3 rounded-lg border-0 bg-transparent px-2 text-left ${transition} ${colors.hoverSurface}`;
const idInput = `h-10 min-w-44 flex-1 rounded-lg border px-3 text-[13px] ${mono} ${colors.border} ${colors.composer} ${colors.ink}`;

/**
 * Every state shown before the workspace opens: a 48px toolbar (settings only) over one 400px left-aligned column,
 * so the picker, its errors and its loading states share one position on the page.
 */
function BootstrapPage({ settings, children }: { settings: boolean; children: ReactNode }) {
  return <div className={`min-h-dvh ${colors.canvas} ${colors.text}`}>
    <div className="flex h-12 items-center justify-end px-3">{settings && <SettingsButton />}</div>
    <div className="mx-auto w-full max-w-[432px] px-4 pt-14 pb-10 max-[600px]:pt-4">{children}</div>
  </div>;
}

function ConnectIdentity({ isMock, onConnect }: { isMock: boolean; onConnect: (id: string) => void }) {
  const [id, setId] = useState('');
  const [error, setError] = useState('');
  const inputId = useId();
  const navigate = useNavigate();
  function watch() {
    navigate(__LOAD_TEST_WATCH__.path);
    onConnect(__LOAD_TEST_WATCH__.userId);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!isId(id)) { setError('Enter a positive decimal user ID within the signed 64-bit range.'); return; }
    onConnect(id);
  }
  return <section>
    <h1 className={pageTitle}>Choose a player</h1>
    <p className={pageIntro}>Open the workspace as an existing player.</p>
    {!isMock && <button type="button" className={`${ui.button} mt-4 w-full`} onClick={watch}>
      <PlayIcon aria-hidden="true" />Watch load test
    </button>}
    <div className={`mt-6 rounded-xl border p-2 ${colors.surface} ${colors.border}`}>
      <ul className="m-0 grid list-none gap-0.5 p-0">
        {(isMock ? FIXTURES : HOST_A_PLAYERS).map(player => <li key={player.id}>
          <button type="button" className={fixtureRow} aria-label={`Use ${player.name}${isMock ? ' fixture' : ''}`} onClick={() => onConnect(player.id)}>
            <Avatar name={player.name} id={player.id} size="sm" />
            <span className="grid min-w-0 flex-1">
              <span className={`truncate text-[15px] leading-5 font-medium ${colors.ink}`}>{player.name}</span>
              <span className={`truncate text-xs leading-4 ${mono} ${colors.muted}`}>{player.id}</span>
            </span>
            <ChevronRightIcon aria-hidden="true" className={`size-4 shrink-0 ${colors.muted}`} />
          </button>
        </li>)}
      </ul>
      <form className={`mt-2 border-t px-2 py-2 pt-4 ${colors.border}`} onSubmit={submit}>
        <label className={`mb-2 block text-xs font-semibold ${colors.text}`} htmlFor={inputId}>User ID</label>
        <div className="flex flex-wrap gap-2">
          <input id={inputId} className={idInput} autoComplete="off" inputMode="numeric" value={id} onChange={event => { setId(event.target.value); setError(''); }} placeholder="1789000000000000011" />
          <button className={`${ui.button} h-10 shrink-0`} type="submit">Open workspace</button>
        </div>
        {error && <p className={`mt-2 mb-0 text-[13px] ${colors.danger}`} role="alert">{error}</p>}
      </form>
    </div>
  </section>;
}

export function App({ isMock }: { isMock: boolean }) {
  // The player and mode live above the routes, so visiting session-free monitoring or demo pages unmounts the
  // workspace without forgetting them. They are memory only: a full reload asks for a player again.
  const [userId, setUserId] = useState('');
  const [selectedMode, setSelectedMode] = useState<Mode | null>(null);
  // Monitoring and the demo runner need no workspace identity or operator session.
  return <AdminNavProvider>
    <Routes>
      <Route path="/admin/metrics" element={<MonitoringPage isMock={isMock} />} />
      <Route path="/demo" element={<DemoPage isMock={isMock} />} />
      <Route path="*" element={<Workspace isMock={isMock} userId={userId} setUserId={setUserId} selectedMode={selectedMode} setSelectedMode={setSelectedMode} />} />
    </Routes>
  </AdminNavProvider>;
}

function Workspace({ isMock, userId, setUserId, selectedMode, setSelectedMode }: {
  isMock: boolean;
  userId: string;
  setUserId: (id: string) => void;
  selectedMode: Mode | null;
  setSelectedMode: (mode: Mode) => void;
}) {
  const queryClient = useQueryClient();
  const { openSettings } = usePreferences();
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

  const settings = !userId || session.isError || !modeAvailable || currentUser.isError;

  return <div className={`min-h-dvh ${colors.surface}`}>
    <SettingsDialog user={userId ? currentUser.data?.data ?? null : null} isMock={isMock} mode={mode} configuredModes={configuredModes}
      sessionState={session.isPending ? 'loading' : session.isError ? 'offline' : 'online'}
      onModeChange={setMode} onChangeUser={changeUser} onRefreshSession={() => void refreshSession()} />
    {session.isPending ? <BootstrapPage settings={settings}><LoadingRows label="Loading operator session" className="py-2" /></BootstrapPage>
      : session.isError ? <BootstrapPage settings={settings}><h1 className={pageTitle}>Operator session unavailable</h1><p className={`${pageIntro} mb-5`}>The operator gateway could not be reached. Check Connection in settings, then try again.</p><ErrorState error={session.error} onRetry={() => void refreshSession()} /></BootstrapPage>
      : !userId ? <BootstrapPage settings={settings}><ConnectIdentity isMock={isMock} onConnect={id => void changeScope(() => setUserId(id))} /></BootstrapPage>
      : !modeAvailable ? <BootstrapPage settings={settings}><h1 className={pageTitle}>Choose a configured mode</h1><p className={pageIntro}>The selected mode is not enabled by this operator session.</p><button className={`${ui.button} mt-5`} onClick={() => openSettings('operator')}>Open DBMS controls</button></BootstrapPage>
      : currentUser.isPending ? <BootstrapPage settings={settings}><LoadingRows label="Opening your workspace" className="py-2" /></BootstrapPage>
      : currentUser.isError ? <BootstrapPage settings={settings}><ErrorState error={currentUser.error} title="Could not select this player" onRetry={() => void currentUser.refetch()} /><button className={`${ui.secondaryButton} mt-4`} onClick={changeUser}>Choose another user</button></BootstrapPage>
      : currentUser.data && scope ? <WorkspaceProvider value={{ scope, user: currentUser.data.data, configuredModes, isMock, setMode, changeUser, refreshSession: () => void refreshSession() }}>
          <Routes>
            <Route path="/" element={<Navigate to="/app" replace />} />
            <Route path="/app" element={<AppPanel />} />
            <Route path="/app/servers/:serverId" element={<AppPanel />} />
            <Route path="/app/servers/:serverId/channels/:channelId" element={<AppPanel />} />
            <Route path="/admin" element={<AdminPanel />} />
            <Route path="*" element={<BootstrapPage settings={false}><h1 className={pageTitle}>Page not found</h1><NavLink className={`mt-2 inline-block ${colors.accentText} hover:underline`} to="/app">Open workspace</NavLink></BootstrapPage>} />
          </Routes>
        </WorkspaceProvider> : null}
  </div>;
}
