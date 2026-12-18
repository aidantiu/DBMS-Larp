import type { JSX, ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ArrowLeftIcon, BarChartIcon, TimerIcon } from '@radix-ui/react-icons';
import { colors, transition, ui } from '../../lib/styles';

/** Class strings both pages use, so sections and panels are identical. */
export const adminUi = {
  section: 'flex min-w-0 flex-col gap-3 not-first:mt-8',
  sectionTitle: `m-0 text-sm leading-5 font-semibold tracking-normal ${colors.ink}`,
  well: `min-w-0 overflow-hidden rounded-lg border ${colors.canvas} ${colors.border}`,
  wellPad: 'p-4',
  tag: 'inline-block rounded-[4px] px-1.5 py-0.5 text-xs leading-4 font-medium whitespace-nowrap',
  control: `${ui.control} h-9! min-h-9! min-w-0 cursor-pointer py-0! not-disabled:hover:border-current not-disabled:active:border-current disabled:cursor-not-allowed disabled:opacity-45`,
} as const;

// Desktop: a 220px column measured like the workspace's channel sidebar. 820px and below: one 48px bar across the top.
const shell = `flex h-dvh overflow-hidden text-sm max-[821px]:flex-col [&_:is(button,a):not(:disabled):active]:translate-y-px ${colors.canvas} ${colors.text}`;
const nav = `flex w-[220px] shrink-0 flex-col ${colors.canvas} ${colors.border}
  max-[821px]:h-12 max-[821px]:w-full max-[821px]:flex-row max-[821px]:items-center max-[821px]:border-b max-[821px]:px-2`;
const navHead = `flex h-12 shrink-0 items-center border-b px-4 max-[821px]:hidden ${colors.border}`;
const navTitle = `m-0 min-w-0 truncate text-base leading-5 font-semibold ${colors.ink}`;
const navList = `m-0 flex min-h-0 min-w-0 flex-1 list-none flex-col gap-2 overflow-y-auto p-2
  max-[821px]:flex-row max-[821px]:items-center max-[821px]:gap-2 max-[821px]:self-stretch max-[821px]:overflow-x-auto max-[821px]:overflow-y-hidden max-[821px]:py-0`;
const row = `flex h-8 min-w-0 items-center gap-2 rounded-lg px-2 text-[15px] leading-5 font-medium whitespace-nowrap [&_svg]:size-4 [&_svg]:shrink-0 active:translate-y-px ${colors.hoverSurface} ${transition}`;
const rowIdle = colors.muted;
const rowCurrent = `${colors.selected} ${colors.ink}`;
const navFoot = `flex shrink-0 items-center gap-2 border-t p-2 max-[821px]:contents ${colors.border}`;
const backLink = `${row} ${rowIdle} flex-1 max-[821px]:order-first max-[821px]:size-8 max-[821px]:flex-none max-[821px]:justify-center max-[821px]:px-0`;
const main = `flex min-h-0 min-w-0 flex-1 flex-col border-l max-[821px]:border-l-0 ${colors.surface} ${colors.border}`;
const header = `flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-6 py-1 max-[761px]:gap-y-0 ${colors.border}`;
const heading = `m-0 min-w-0 truncate text-base leading-5 font-semibold tracking-normal ${colors.ink}`;
const note = `m-0 ${adminUi.tag} ${colors.warningSoft} ${colors.warning}`;
const body = 'min-h-0 flex-1 overflow-y-auto p-6';

const LINKS = [
  { to: '/admin', label: 'Benchmark console', icon: <TimerIcon aria-hidden="true" />, end: true },
  { to: '/admin/metrics', label: 'Monitoring', icon: <BarChartIcon aria-hidden="true" />, end: false },
] as const;

export function AdminLayout({ title, synthetic = false, actions, footer, children }: {
  title: string;
  synthetic?: boolean;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  return <div className={shell}>
    <nav className={nav} aria-label="Admin">
      <div className={navHead}><p className={navTitle}>Admin</p></div>
      <ul className={navList}>
        {LINKS.map(link => <li key={link.to} className="shrink-0">
          <NavLink to={link.to} end={link.end} className={({ isActive }) => `${row} ${isActive ? rowCurrent : rowIdle}`}>
            {link.icon}<span className="min-w-0 truncate">{link.label}</span>
          </NavLink>
        </li>)}
      </ul>
      <div className={navFoot}>
        <Link to="/app" className={backLink} aria-label="Back to workspace" title="Back to workspace">
          <ArrowLeftIcon aria-hidden="true" /><span className="min-w-0 truncate max-[821px]:sr-only">Back to workspace</span>
        </Link>
        {footer && <div className="flex shrink-0 items-center gap-2 max-[821px]:order-last [&_button]:p-2! [&_svg]:size-4!">{footer}</div>}
      </div>
    </nav>
    <main className={main}>
      <header className={header}>
        <h1 className={heading}>{title}</h1>
        {synthetic && <p className={note} role="note">Synthetic, not benchmark evidence.</p>}
        {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      <div className={body}>{children}</div>
    </main>
  </div>;
}
