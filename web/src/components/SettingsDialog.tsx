import { useEffect } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeftIcon, CheckIcon, ChatBubbleIcon, Cross2Icon, DashboardIcon, EyeOpenIcon, GearIcon, InfoCircledIcon, Link2Icon, MixerHorizontalIcon, PersonIcon, ReloadIcon } from '@radix-ui/react-icons';
import { Link } from 'react-router-dom';
import { MODE_LABELS, type Mode, type User } from '../lib/models';
import { THEMES, usePreferences, type MessageFontSize, type SettingsSection } from '../lib/preferences';
import { Avatar } from './Avatar';
import { useDialogFocusReturn } from './ui';
import './settings.css';

interface SettingsDialogProps {
  user: User | null;
  isMock: boolean;
  mode: Mode | null;
  configuredModes: readonly Mode[];
  sessionState: 'loading' | 'online' | 'offline';
  onModeChange: (mode: Mode) => void;
  onChangeUser: () => void;
  onRefreshSession: () => void;
}
const SECTIONS = [
  { id: 'account', name: 'Account', icon: PersonIcon },
  { id: 'appearance', name: 'Appearance', icon: MixerHorizontalIcon },
  { id: 'accessibility', name: 'Accessibility', icon: EyeOpenIcon },
  { id: 'connection', name: 'Connection', icon: Link2Icon },
  { id: 'operator', name: 'DBMS controls', icon: DashboardIcon },
  { id: 'about', name: 'About', icon: InfoCircledIcon },
] satisfies { id: SettingsSection; name: string; icon: typeof PersonIcon }[];

export function SettingsDialog({ user, isMock, mode, configuredModes, sessionState, onModeChange, onChangeUser, onRefreshSession }: SettingsDialogProps) {
  const { theme, setTheme, motionEnabled, setMotionEnabled, animationsEnabled, messageFontSize, setMessageFontSize,
    resetPreferences, storageError, settingsOpen, settingsSection, setSettingsSection, openSettings, closeSettings } = usePreferences();
  const systemReducedMotion = motionEnabled && !animationsEnabled;
  const focusReturn = useDialogFocusReturn();
  const section = SECTIONS.find(item => item.id === settingsSection)!;
  const connection = sessionState === 'offline' ? 'Offline' : sessionState === 'loading' ? 'Connecting' : isMock ? 'Local demo' : 'Gateway online';

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && event.code === 'KeyD') {
        event.preventDefault();
        if (event.repeat) return;
        if (settingsOpen && settingsSection === 'operator') closeSettings(); else openSettings('operator');
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [settingsOpen, settingsSection, openSettings, closeSettings]);

  function changePlayer() { closeSettings(); onChangeUser(); }

  return <Dialog.Root open={settingsOpen} onOpenChange={open => { if (!open) closeSettings(); }}>
    <AnimatePresence>
      {settingsOpen && <Dialog.Portal forceMount>
        <Dialog.Overlay forceMount asChild><motion.div className="modal-overlay settings-overlay" initial={animationsEnabled ? { opacity: 0 } : false} animate={{ opacity: 1 }} exit={{ opacity: 0 }} /></Dialog.Overlay>
        <Dialog.Content {...focusReturn} forceMount asChild>
          <motion.section className="settings-dialog" initial={animationsEnabled ? { opacity: 0, scale: .98 } : false} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: animationsEnabled ? .98 : 1 }}>
            <Dialog.Title className="sr-only">User settings</Dialog.Title>
            <Dialog.Description className="sr-only">Manage your profile selection, appearance, animation preferences and connection.</Dialog.Description>
            <aside className="settings-sidebar">
              <div className="settings-user"><Avatar name={user?.name ?? ''} id={user?.id} /><div><strong>{user?.name ?? 'Your workspace'}</strong><span>Personal settings</span></div></div>
              <nav aria-label="Settings sections">
                {SECTIONS.map(item => <button key={item.id} type="button" aria-current={settingsSection === item.id ? 'page' : undefined}
                  onClick={() => setSettingsSection(item.id)}><item.icon />{item.name}</button>)}
              </nav>
              <div className="settings-shortcut"><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>D</kbd><span>DBMS controls</span></div>
            </aside>
            <div className="settings-main">
              <header className="settings-header"><h1>{section.name}</h1><Dialog.Close className="icon-button" aria-label="Close settings" title="Close settings (Esc)"><Cross2Icon /></Dialog.Close></header>
              <div className="settings-body">
                {settingsSection === 'account' && <section className="settings-section">
                  <h2>Account info</h2>
                  <div className="settings-profile-card"><Avatar name={user?.name ?? ''} id={user?.id} /><div><strong>{user?.name ?? 'No player selected'}</strong><p>{connection}</p></div></div>
                  <div className="settings-row"><div><h3>Username</h3><p>{user?.name ?? 'Choose an existing player to open a workspace.'}</p></div></div>
                  {user && <div className="settings-row"><div><h3>Player ID</h3><p className="mono settings-id">{user.id}</p></div></div>}
                  <div className="settings-row"><div><h3>Workspace profile</h3><p>Switch to another existing player and their servers.</p></div><button className="button secondary" onClick={changePlayer}>Change player</button></div>
                </section>}
                {settingsSection === 'appearance' && <section className="settings-section">
                  <h2>Appearance</h2><p className="muted">Make yourself at home.</p>
                  <fieldset className="theme-options"><legend>Theme</legend>
                    {THEMES.map(item => <label key={item.id} className="theme-option" data-selected={theme === item.id}>
                      <input type="radio" name="theme" value={item.id} checked={theme === item.id} onChange={() => setTheme(item.id)} />
                      <span className={`theme-preview preview-${item.id}`} aria-hidden="true"><i /><span><b /><b /><b /></span>{theme === item.id && <CheckIcon />}</span>
                      <strong>{item.name}</strong><small>{item.description}</small>
                    </label>)}
                  </fieldset>
                  <div className="settings-row font-scale-row"><div><h3>Chat font size</h3><p>Only message text changes size.</p></div><output htmlFor="message-font-size">{messageFontSize}px</output></div>
                  <input id="message-font-size" className="font-size-slider" type="range" min="14" max="18" step="2" value={messageFontSize} aria-label="Chat font size" onChange={event => setMessageFontSize(Number(event.target.value) as MessageFontSize)} />
                  <div className="font-size-labels" aria-hidden="true"><span>14</span><span>16</span><span>18</span></div>
                  <div className="settings-message-preview"><Avatar name={user?.name ?? 'Player'} id={user?.id} /><div><strong>{user?.name ?? 'Player'}</strong><p>Ready for another match?</p></div></div>
                  <button className="button secondary" onClick={resetPreferences}>Reset preferences</button>
                </section>}
                {settingsSection === 'accessibility' && <section className="settings-section">
                  <h2>Motion & keyboard</h2>
                  <label className="settings-row switch-row"><div><h3>Enable animations</h3><p>200ms transitions for panels, lists and match reveals.</p></div><input type="checkbox" role="switch" aria-label="Enable animations" checked={motionEnabled} onChange={event => setMotionEnabled(event.target.checked)} /></label>
                  {systemReducedMotion && <p className="settings-notice">Your system requests reduced motion. Movement and the match roulette stay off, even with this preference enabled.</p>}
                  <h3 className="settings-subheading">Keyboard shortcuts</h3>
                  <div className="settings-row"><span>DBMS controls</span><span className="key-combo"><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>D</kbd></span></div>
                  <div className="settings-row"><span>Close a dialog</span><kbd>Esc</kbd></div>
                  <div className="settings-row"><span>Send a message</span><kbd>Enter</kbd></div>
                  <div className="settings-row"><span>New line</span><span className="key-combo"><kbd>Shift</kbd><kbd>Enter</kbd></span></div>
                </section>}
                {settingsSection === 'connection' && <section className="settings-section">
                  <h2>Connection</h2>
                  <p className="settings-connection" role="status"><span className="connection-dot" data-state={sessionState === 'online' && isMock ? 'demo' : sessionState} />{connection}</p>
                  <div className="settings-row"><div><h3>Data source</h3><p>{isMock ? 'Local fixtures. Not connected to a VPC.' : 'Same-origin operator gateway. VPC health is not exposed by the current contract.'}</p></div></div>
                  <div className="settings-row"><div><h3>Client origin</h3><p className="mono settings-id">{window.location.origin}</p></div></div>
                  <button className="button secondary" onClick={onRefreshSession}><ReloadIcon />Refresh connection</button>
                </section>}
                {settingsSection === 'operator' && <section className="settings-section">
                  <h2>DBMS controls</h2><p className="muted">Request configuration and benchmark tools.</p>
                  <label className="field operator-mode">Request mode<select value={mode ?? ''} disabled={sessionState !== 'online' || configuredModes.length === 0} onChange={event => onModeChange(event.target.value as Mode)}>
                    {(mode === null || !configuredModes.includes(mode)) && <option value="">Choose a configured mode</option>}
                    {configuredModes.map(value => <option key={value} value={value}>{MODE_LABELS[value]}</option>)}
                  </select></label>
                  <p className="muted settings-caption">Changes request headers only. Does not apply migrations.</p>
                  <div className="operator-actions"><Link className="button secondary" to="/app" onClick={closeSettings}><ChatBubbleIcon />Workspace</Link><Link className="button" to="/admin" onClick={closeSettings}><DashboardIcon />Benchmark console</Link></div>
                  <div className="settings-row"><div><h3>Operator session</h3><p>{connection}</p></div><button className="icon-button" aria-label="Refresh operator session" title="Refresh operator session" onClick={onRefreshSession}><ReloadIcon /></button></div>
                </section>}
                {settingsSection === 'about' && <section className="settings-section">
                  <h2>Discord-lite</h2><p>A small chat and ranking workspace for DBMS-Larp.</p>
                  <div className="settings-row"><div><h3>Current data</h3><p>{isMock ? 'Messages, plans, timings and match results use local fixtures. They are not real benchmark evidence. Reloading resets fixture data.' : 'Requests use the configured operator gateway. No mock fallback is enabled.'}</p></div></div>
                  <div className="settings-row"><div><h3>Data attribution</h3><p><a href="https://oracleselixir.com/" target="_blank" rel="noreferrer">Oracle’s Elixir</a> · <a href="https://lol.fandom.com/" target="_blank" rel="noreferrer">Leaguepedia</a></p></div></div>
                  <div className="settings-row"><div><h3>Appearance reference</h3><p><a href="https://support.discord.com/hc/en-us/articles/207260127-How-to-Change-Discord-Color-Themes-and-Customize-Appearance-Settings" target="_blank" rel="noreferrer">Discord’s appearance guide</a>. Night is this app’s deeper, cool-toned preset.</p></div></div>
                  <p className="muted">Contract and security reviews, real integration and load gates remain separate from this frontend.</p>
                </section>}
                {storageError && <p className="settings-notice" role="status">{storageError}</p>}
              </div>
            </div>
          </motion.section>
        </Dialog.Content>
      </Dialog.Portal>}
    </AnimatePresence>
  </Dialog.Root>;
}

export function SettingsButton() {
  const { openSettings } = usePreferences();
  return <button type="button" className="icon-button" aria-label="User settings" title="User settings" onClick={() => openSettings()}><GearIcon /></button>;
}

export function WorkspaceBackLink() {
  return <Link to="/app" className="icon-button" aria-label="Back to workspace" title="Back to workspace"><ArrowLeftIcon /></Link>;
}
