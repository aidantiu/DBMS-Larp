import { useEffect } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeftIcon, CheckIcon, ChatBubbleIcon, Cross2Icon, DashboardIcon, EyeOpenIcon, GearIcon, InfoCircledIcon, Link2Icon, MixerHorizontalIcon, PersonIcon, ReloadIcon } from '@radix-ui/react-icons';
import { Link } from 'react-router-dom';
import { MODE_LABELS, type Mode, type User } from '../lib/models';
import { THEMES, usePreferences, type MessageFontSize, type SettingsSection, type Theme } from '../lib/preferences';
import { colors, mono, ui } from '../lib/styles';
import { Avatar } from './Avatar';
import { useDialogFocusReturn } from './ui';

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

const inkHover = 'enabled:hover:text-[#f2f3f5] light:enabled:hover:text-[#202127] night:enabled:hover:text-[#eff1fa] onyx:enabled:hover:text-[#f4f4f7]';
const anchorInkHover = 'hover:text-[#f2f3f5] light:hover:text-[#202127] night:hover:text-[#eff1fa] onyx:hover:text-[#f4f4f7]';
const kbd = `inline-block min-w-[22px] rounded border border-b-2 px-[5px] py-0.5 text-center font-['Noto_Sans_Variable',sans-serif] text-[11px] leading-[normal] ${colors.border} ${colors.muted} ${colors.composer}`;
const keyCombo = 'inline-flex gap-1';
const settingsRow = `flex items-center justify-between gap-6 border-b py-[22px] max-[580px]:gap-4 ${colors.border}`;
const rowTitle = `mb-[5px] text-[14px] font-medium ${colors.ink}`;
const rowText = `mb-0 text-[13px] ${colors.muted}`;
const rowId = `mb-0 text-[12px] [overflow-wrap:anywhere] ${mono} ${colors.muted}`;
const sectionTitle = `mb-2 text-[22px] font-medium ${colors.ink}`;
const sectionText = 'text-[13px]';
const notice = `rounded-md p-3 leading-normal ${colors.warningSoft} ${colors.warning}`;
const rowButton = 'max-[580px]:px-2.5 max-[580px]:text-xs';
const sectionButton = 'mt-6';
const iconButton = `${ui.iconButton} ${inkHover}`;
const anchorIconButton = `${ui.iconButton} ${colors.hoverSurface} ${anchorInkHover}`;
const linkPrimary = `${ui.button} hover:bg-[#4752c4]`;
const linkSecondary = `${ui.secondaryButton} ${colors.hoverSurface} hover:border-[#adb0ba] light:hover:border-[#62646d] night:hover:border-[#a0a9bf] onyx:hover:border-[#a1a1ac]`;
const textLink = `${colors.accentText} hover:underline`;
const navButton = 'flex min-h-9 w-full items-center gap-2.5 rounded-md border-0 px-2.5 py-2 text-left text-sm [&_svg]:size-[18px] [&_svg]:shrink-0 max-[580px]:min-h-8 max-[580px]:w-auto max-[580px]:px-[9px] max-[580px]:py-1.5 max-[580px]:text-xs max-[580px]:whitespace-nowrap max-[580px]:[&_svg]:size-[15px]';
const navIdle = `bg-transparent ${colors.muted} ${colors.hoverSurface} hover:text-[#f2f3f5] light:hover:text-[#202127] night:hover:text-[#eff1fa] onyx:hover:text-[#f4f4f7]`;
const navCurrent = `font-medium ${colors.selected} ${colors.ink}`;
const previewOutline = 'peer-focus-visible:outline-2 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-[#a4adff] light:peer-focus-visible:outline-[#4752c4] night:peer-focus-visible:outline-[#abb4ff] onyx:peer-focus-visible:outline-[#a9b1ff]';
const PREVIEWS: Record<Theme, { surface: string; side: string; line: string }> = {
  light: { surface: 'bg-[#fbfbfb]', side: 'bg-[#f3f3f4]', line: 'bg-[#c8c9ce]' },
  dark: { surface: 'bg-[#313338]', side: 'bg-[#27282d]', line: 'bg-[#787b84]' },
  night: { surface: 'bg-[#171b25]', side: 'bg-[#10131b]', line: 'bg-[#626e88]' },
  onyx: { surface: 'bg-[#0c0c0f]', side: 'bg-[#050506]', line: 'bg-[#62626b]' },
};
const DOT_COLORS = { demo: colors.warning, loading: colors.warning, offline: colors.danger, online: colors.success } as const;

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
  const dotState = sessionState === 'online' && isMock ? 'demo' : sessionState;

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
        <Dialog.Overlay forceMount asChild><motion.div className={`fixed inset-0 z-50 ${colors.overlay}`} initial={animationsEnabled ? { opacity: 0 } : false} animate={{ opacity: 1 }} exit={{ opacity: 0 }} /></Dialog.Overlay>
        <Dialog.Content {...focusReturn} forceMount asChild>
          <motion.section className={`fixed inset-[max(24px,4dvh)_max(24px,4vw)] z-51 m-auto grid max-w-[1260px] grid-cols-[230px_minmax(0,1fr)] overflow-hidden rounded-xl border shadow-[0_24px_80px_rgb(0_0_0/.3)] max-[860px]:inset-4 max-[860px]:grid-cols-[190px_minmax(0,1fr)] max-[580px]:inset-0 max-[580px]:flex max-[580px]:flex-col max-[580px]:rounded-none max-[580px]:border-0 ${colors.surface} ${colors.text} ${colors.border}`} initial={animationsEnabled ? { opacity: 0, scale: .98 } : false} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: animationsEnabled ? .98 : 1 }}>
            <Dialog.Title className="sr-only">User settings</Dialog.Title>
            <Dialog.Description className="sr-only">Manage your profile selection, appearance, animation preferences and connection.</Dialog.Description>
            <aside className={`flex min-h-0 flex-col border-r px-3 pt-6 pb-5 max-[580px]:shrink-0 max-[580px]:border-r-0 max-[580px]:border-b max-[580px]:pt-3 max-[580px]:pb-2 ${colors.sidebar} ${colors.border}`}>
              <div className="flex items-center gap-2.5 px-2.5 pb-[22px] max-[580px]:px-1 max-[580px]:pb-2.5"><Avatar name={user?.name ?? ''} id={user?.id} /><div className="grid min-w-0 gap-[3px]"><strong className={`overflow-hidden text-sm font-semibold text-ellipsis ${colors.ink}`}>{user?.name ?? 'Your workspace'}</strong><span className={`text-[11px] ${colors.muted}`}>Personal settings</span></div></div>
              <nav aria-label="Settings sections" className="grid gap-[3px] overflow-y-auto max-[580px]:flex max-[580px]:gap-1 max-[580px]:overflow-x-auto max-[580px]:p-[3px]">
                {SECTIONS.map(item => <button key={item.id} type="button" aria-current={settingsSection === item.id ? 'page' : undefined}
                  className={`${navButton} ${settingsSection === item.id ? navCurrent : navIdle}`}
                  onClick={() => setSettingsSection(item.id)}><item.icon />{item.name}</button>)}
              </nav>
              <div className="mx-2.5 mt-auto mb-0 flex flex-wrap items-center gap-1 pt-6 max-[580px]:hidden"><kbd className={kbd}>Ctrl</kbd><kbd className={kbd}>Shift</kbd><kbd className={kbd}>D</kbd><span className={`mt-1 w-full text-[11px] ${colors.muted}`}>DBMS controls</span></div>
            </aside>
            <div className="flex min-h-0 min-w-0 flex-col max-[580px]:flex-1">
              <header className={`flex flex-[0_0_48px] items-center justify-between border-b px-4 py-2 ${colors.border}`}><h1 className={`m-0 text-[14px] font-medium tracking-[0] ${colors.ink}`}>{section.name}</h1><Dialog.Close className={iconButton} aria-label="Close settings" title="Close settings (Esc)"><Cross2Icon /></Dialog.Close></header>
              <div data-settings-body className="flex-1 overflow-y-auto overscroll-contain px-[clamp(24px,7vw,110px)] pt-12 pb-10 max-[860px]:px-6 max-[860px]:py-7 max-[580px]:px-5 max-[580px]:py-6">
                {settingsSection === 'account' && <section className="mx-auto max-w-[700px]">
                  <h2 className={sectionTitle}>Account info</h2>
                  <div className="flex items-center gap-3.5 pt-6 pb-3"><Avatar name={user?.name ?? ''} id={user?.id} size="xl" /><div><strong className={`text-[20px] ${colors.ink}`}>{user?.name ?? 'No player selected'}</strong><p className={`mt-1 mb-0 text-xs ${colors.muted}`}>{connection}</p></div></div>
                  <div className={settingsRow}><div><h3 className={rowTitle}>Username</h3><p className={rowText}>{user?.name ?? 'Choose an existing player to open a workspace.'}</p></div></div>
                  {user && <div className={settingsRow}><div><h3 className={rowTitle}>Player ID</h3><p className={rowId}>{user.id}</p></div></div>}
                  <div className={settingsRow}><div><h3 className={rowTitle}>Workspace profile</h3><p className={rowText}>Switch to another existing player and their servers.</p></div><button className={`${ui.secondaryButton} ${rowButton}`} onClick={changePlayer}>Change player</button></div>
                </section>}
                {settingsSection === 'appearance' && <section className="mx-auto max-w-[700px]">
                  <h2 className={sectionTitle}>Appearance</h2><p className={`${sectionText} ${colors.muted}`}>Make yourself at home.</p>
                  <fieldset className="mt-7 mb-4 grid grid-cols-4 gap-3 border-0 p-0 max-[860px]:grid-cols-2"><legend className={`mb-3 p-0 text-[13px] font-semibold ${colors.ink}`}>Theme</legend>
                    {THEMES.map(item => <label key={item.id} className="relative min-w-0 cursor-pointer p-0" data-selected={theme === item.id}>
                      <input type="radio" name="theme" value={item.id} checked={theme === item.id} onChange={() => setTheme(item.id)} className="peer absolute m-0 h-[84px] w-full cursor-pointer opacity-0" />
                      <span className={`relative flex h-[84px] overflow-hidden rounded-lg border-2 peer-checked:border-[#5865f2] ${PREVIEWS[item.id].surface} ${colors.border} ${previewOutline}`} aria-hidden="true"><i className={`w-[28%] not-italic ${PREVIEWS[item.id].side}`} /><span className="grid flex-1 content-center gap-2 p-3"><b className={`block h-1 w-[90%] rounded-[2px] ${PREVIEWS[item.id].line}`} /><b className={`block h-1 w-[65%] rounded-[2px] ${PREVIEWS[item.id].line}`} /><b className={`block h-1 w-[90%] rounded-[2px] ${PREVIEWS[item.id].line}`} /></span>{theme === item.id && <CheckIcon className="absolute top-[5px] right-[5px] size-[18px] rounded-full bg-[#5865f2] p-0.5 text-white" />}</span>
                      <strong className={`mt-[9px] mb-0.5 block text-[13px] font-medium ${colors.text}`}>{item.name}</strong><small className={`block text-[11px] leading-[1.4] ${colors.muted}`}>{item.description}</small>
                    </label>)}
                  </fieldset>
                  <div className="flex items-center justify-between gap-6 pt-[22px] pb-3 max-[580px]:gap-4"><div><h3 className={rowTitle}>Chat font size</h3><p className={rowText}>Only message text changes size.</p></div><output htmlFor="message-font-size" className={`text-[13px] tabular-nums ${colors.muted}`}>{messageFontSize}px</output></div>
                  <input id="message-font-size" className="w-full cursor-pointer accent-[#5865f2]" type="range" min="14" max="18" step="2" value={messageFontSize} aria-label="Chat font size" onChange={event => setMessageFontSize(Number(event.target.value) as MessageFontSize)} />
                  <div className={`mt-[5px] flex justify-between text-[11px] ${colors.muted}`} aria-hidden="true"><span>14</span><span>16</span><span>18</span></div>
                  <div className={`mt-6 flex items-start gap-3 rounded-lg px-4 py-[22px] ${colors.sidebar}`}><Avatar name={user?.name ?? 'Player'} id={user?.id} /><div><strong className={`text-[14px] font-medium ${colors.ink}`}>{user?.name ?? 'Player'}</strong><p className="mt-1 mb-0 text-[16px] leading-[1.375] chat-small:text-[14px] chat-large:text-[18px]">Ready for another match?</p></div></div>
                  <button className={`${ui.secondaryButton} ${sectionButton}`} onClick={resetPreferences}>Reset preferences</button>
                </section>}
                {settingsSection === 'accessibility' && <section className="mx-auto max-w-[700px]">
                  <h2 className={sectionTitle}>Motion & keyboard</h2>
                  <label className={`${settingsRow} cursor-pointer`}><div><h3 className={rowTitle}>Enable animations</h3><p className={rowText}>200ms transitions for panels, lists and match reveals.</p></div><input type="checkbox" role="switch" aria-label="Enable animations" checked={motionEnabled} onChange={event => setMotionEnabled(event.target.checked)}
                    className={`m-0 h-6 w-10 flex-none cursor-pointer appearance-none rounded-[14px]! border-0 p-[3px] checked:bg-[#5865f2] before:block before:size-[18px] before:rounded-full before:bg-[#f2f3f5] before:transition-transform before:duration-200 light:before:bg-[#202127] night:before:bg-[#eff1fa] onyx:before:bg-[#f4f4f7] checked:before:translate-x-4 checked:before:bg-white motion-reduce:before:duration-0 no-motion:before:duration-0 ${colors.selected}`} /></label>
                  {systemReducedMotion && <p className={`my-[18px] text-[13px] ${notice}`}>Your system requests reduced motion. Movement and the match roulette stay off, even with this preference enabled.</p>}
                  <h3 className={`mt-9 text-[15px] ${colors.ink}`}>Keyboard shortcuts</h3>
                  <div className={settingsRow}><span>DBMS controls</span><span className={keyCombo}><kbd className={kbd}>Ctrl</kbd><kbd className={kbd}>Shift</kbd><kbd className={kbd}>D</kbd></span></div>
                  <div className={settingsRow}><span>Close a dialog</span><kbd className={kbd}>Esc</kbd></div>
                  <div className={settingsRow}><span>Send a message</span><kbd className={kbd}>Enter</kbd></div>
                  <div className={settingsRow}><span>New line</span><span className={keyCombo}><kbd className={kbd}>Shift</kbd><kbd className={kbd}>Enter</kbd></span></div>
                </section>}
                {settingsSection === 'connection' && <section className="mx-auto max-w-[700px]">
                  <h2 className={sectionTitle}>Connection</h2>
                  <p className="mt-6 mb-1 flex items-center gap-2 text-[13px] font-medium" role="status"><span className={`inline-block size-2 flex-none rounded-full bg-current ${DOT_COLORS[dotState]}`} data-state={dotState} />{connection}</p>
                  <div className={settingsRow}><div><h3 className={rowTitle}>Data source</h3><p className={rowText}>{isMock ? 'Local fixtures. Not connected to a VPC.' : 'Same-origin operator gateway. VPC health is not exposed by the current contract.'}</p></div></div>
                  <div className={settingsRow}><div><h3 className={rowTitle}>Client origin</h3><p className={rowId}>{window.location.origin}</p></div></div>
                  <button className={`${ui.secondaryButton} ${sectionButton}`} onClick={onRefreshSession}><ReloadIcon />Refresh connection</button>
                </section>}
                {settingsSection === 'operator' && <section className="mx-auto max-w-[700px]">
                  <h2 className={sectionTitle}>DBMS controls</h2><p className={`${sectionText} ${colors.muted}`}>Request configuration and benchmark tools.</p>
                  <label className={`${ui.field} mt-7 max-w-[420px]`}>Request mode<select className={ui.control} value={mode ?? ''} disabled={sessionState !== 'online' || configuredModes.length === 0} onChange={event => onModeChange(event.target.value as Mode)}>
                    {(mode === null || !configuredModes.includes(mode)) && <option value="">Choose a configured mode</option>}
                    {configuredModes.map(value => <option key={value} value={value}>{MODE_LABELS[value]}</option>)}
                  </select></label>
                  <p className={`mt-2.5 text-xs ${colors.muted}`}>Changes request headers only. Does not apply migrations.</p>
                  <div className="mt-7 flex flex-wrap gap-2.5"><Link className={linkSecondary} to="/app" onClick={closeSettings}><ChatBubbleIcon />Workspace</Link><Link className={linkPrimary} to="/admin" onClick={closeSettings}><DashboardIcon />Benchmark console</Link></div>
                  <div className={settingsRow}><div><h3 className={rowTitle}>Operator session</h3><p className={rowText}>{connection}</p></div><button className={iconButton} aria-label="Refresh operator session" title="Refresh operator session" onClick={onRefreshSession}><ReloadIcon /></button></div>
                </section>}
                {settingsSection === 'about' && <section className="mx-auto max-w-[700px]">
                  <h2 className={sectionTitle}>Discord-lite</h2><p className={sectionText}>A small chat and ranking workspace for DBMS-Larp.</p>
                  <div className={settingsRow}><div><h3 className={rowTitle}>Current data</h3><p className={rowText}>{isMock ? 'Messages, plans, timings and match results use local fixtures. They are not real benchmark evidence. Reloading resets fixture data.' : 'Requests use the configured operator gateway. No mock fallback is enabled.'}</p></div></div>
                  <div className={settingsRow}><div><h3 className={rowTitle}>Data attribution</h3><p className={rowText}><a className={textLink} href="https://oracleselixir.com/" target="_blank" rel="noreferrer">Oracle’s Elixir</a> · <a className={textLink} href="https://lol.fandom.com/" target="_blank" rel="noreferrer">Leaguepedia</a></p></div></div>
                  <div className={settingsRow}><div><h3 className={rowTitle}>Appearance reference</h3><p className={rowText}><a className={textLink} href="https://support.discord.com/hc/en-us/articles/207260127-How-to-Change-Discord-Color-Themes-and-Customize-Appearance-Settings" target="_blank" rel="noreferrer">Discord’s appearance guide</a>. Night is this app’s deeper, cool-toned preset.</p></div></div>
                  <p className={`${sectionText} ${colors.muted}`}>Contract and security reviews, real integration and load gates remain separate from this frontend.</p>
                </section>}
                {storageError && <p className={`my-[18px] text-xs ${notice}`} role="status">{storageError}</p>}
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
  return <button type="button" className={iconButton} aria-label="User settings" title="User settings" onClick={() => openSettings()}><GearIcon /></button>;
}

export function WorkspaceBackLink() {
  return <Link to="/app" className={anchorIconButton} aria-label="Back to workspace" title="Back to workspace"><ArrowLeftIcon /></Link>;
}
