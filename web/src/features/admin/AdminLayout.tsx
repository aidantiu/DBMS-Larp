import { createContext, useContext, useEffect, useState, type JSX, type ReactNode } from 'react';
import { Link, NavLink, matchPath, useLocation } from 'react-router-dom';
import { ArrowLeftIcon, BarChartIcon, PlayIcon, TimerIcon } from '@radix-ui/react-icons';
import { colors, transition, ui } from '../../lib/styles';

const mutedBorderHover = 'not-disabled:hover:border-[#adb0ba] light:not-disabled:hover:border-[#62646d] night:not-disabled:hover:border-[#a0a9bf] onyx:not-disabled:hover:border-[#a1a1ac]';

/** Class strings both pages use, so sections and panels are identical. */
export const adminUi = {
  section: 'flex min-w-0 flex-col gap-3 not-first:mt-8',
  sectionTitle: `m-0 text-sm leading-5 font-semibold tracking-normal ${colors.ink}`,
  well: `min-w-0 overflow-hidden rounded-lg border ${colors.canvas} ${colors.border}`,
  wellPad: 'p-4',
  tag: 'inline-block rounded-[4px] px-1.5 py-0.5 text-xs leading-4 font-medium whitespace-nowrap',
  control: `${ui.control} h-9! min-h-9! min-w-0 py-0! [&:is(select)]:cursor-pointer ${mutedBorderHover} disabled:cursor-not-allowed disabled:opacity-45`,
} as const;

const LINKS = [
  { to: '/admin', label: 'Benchmark console', icon: <TimerIcon aria-hidden="true" />, end: true },
  { to: '/admin/metrics', label: 'Monitoring', icon: <BarChartIcon aria-hidden="true" />, end: false },
  { to: '/demo', label: 'Live load test', icon: <PlayIcon aria-hidden="true" />, end: true },
] as const;

const AdminSearches = createContext<Map<string, string> | null>(null);

/**
 * Remembers the last query string of each admin destination for this page load, so switching pages in the
 * sidebar keeps `?run=` and the monitoring filters. Render it above the routes; a full reload starts empty.
 */
export function AdminNavProvider({ children }: { children: ReactNode }) {
  const [searches] = useState(() => new Map<string, string>());
  return <AdminSearches.Provider value={searches}>{children}</AdminSearches.Provider>;
}

function useAdminSearches(): Map<string, string> {
  const searches = useContext(AdminSearches);
  if (!searches) throw new Error('AdminLayout must be rendered inside AdminNavProvider.');
  return searches;
}

// Desktop: a 220px grid column measured like the workspace's channel sidebar, back link and footer in its last row.
// 820px and below: one 48px bar across the top, in DOM order (back, links, footer).
const shell = `flex h-dvh overflow-hidden text-sm max-[821px]:flex-col ${colors.canvas} ${colors.text}`;
const nav = `grid w-[220px] shrink-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)_auto] ${colors.canvas} ${colors.border}
  max-[821px]:flex max-[821px]:h-12 max-[821px]:w-full max-[821px]:items-center max-[821px]:border-b max-[821px]:px-2`;
const navHead = `col-span-2 row-start-1 flex h-12 items-center border-b px-4 max-[821px]:hidden ${colors.border}`;
const navTitle = `m-0 min-w-0 truncate text-base leading-5 font-semibold ${colors.ink}`;
const navList = `col-span-2 row-start-2 m-0 flex min-h-0 min-w-0 list-none flex-col gap-2 overflow-y-auto p-2
  max-[821px]:flex-1 max-[821px]:flex-row max-[821px]:items-center max-[821px]:self-stretch max-[821px]:overflow-x-auto max-[821px]:overflow-y-hidden max-[821px]:py-0`;
const row = `flex h-8 min-w-0 items-center gap-2 rounded-lg px-2 text-[15px] leading-5 font-medium whitespace-nowrap [&_svg]:size-4 [&_svg]:shrink-0 active:translate-y-px ${transition}`;
const rowIdle = `${colors.muted} ${colors.hoverSurface}`;
const rowCurrent = `${colors.selected} ${colors.ink}`;
const backCell = `col-start-1 row-start-3 flex min-w-0 items-center border-t p-2 max-[821px]:shrink-0 max-[821px]:border-t-0 max-[821px]:p-0 ${colors.border}`;
const backLink = `${row} ${rowIdle} w-full max-[821px]:size-8 max-[821px]:justify-center max-[821px]:px-0`;
const footerCell = `col-start-2 row-start-3 flex items-center gap-2 border-t py-2 pr-2 max-[821px]:shrink-0 max-[821px]:border-t-0 max-[821px]:p-0 [&_button]:p-2! [&_svg]:size-4! ${colors.border}`;
const main = `flex min-h-0 min-w-0 flex-1 flex-col border-l max-[821px]:border-l-0 ${colors.surface} ${colors.border}`;
const header = `flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-6 py-1 ${colors.border}`;
const heading = `m-0 min-w-0 truncate text-base leading-5 font-semibold tracking-normal ${colors.ink}`;
const note = `m-0 ${adminUi.tag} ${colors.warningSoft} ${colors.warning}`;
const body = '@container/admin-body min-h-0 flex-1 overflow-y-auto p-6';

export function AdminLayout({ title, synthetic = false, actions, footer, children }: {
  title: string;
  synthetic?: boolean;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  const searches = useAdminSearches();
  const { pathname, search } = useLocation();
  const current = LINKS.find(link => matchPath({ path: link.to, end: link.end }, pathname))?.to;
  // A plain map, not state: only the visible page writes its own entry, and the other entries cannot change while it is shown.
  useEffect(() => { if (current) searches.set(current, search); }, [searches, current, search]);

  return <div className={shell}>
    <nav className={nav} aria-label="Admin">
      <div className={navHead}><p className={navTitle}>Admin</p></div>
      <div className={`${backCell} ${footer ? '' : 'col-span-2'}`}>
        <Link to="/app" className={backLink} aria-label="Back to workspace">
          <ArrowLeftIcon aria-hidden="true" /><span className="min-w-0 truncate max-[821px]:sr-only">Back to workspace</span>
        </Link>
      </div>
      <ul className={navList}>
        {LINKS.map(link => <li key={link.to} className="shrink-0">
          <NavLink to={{ pathname: link.to, search: link.to === current ? search : searches.get(link.to) ?? '' }} end={link.end}
            className={({ isActive }) => `${row} ${isActive ? rowCurrent : rowIdle}`}>
            {link.icon}<span className="min-w-0 truncate">{link.label}</span>
          </NavLink>
        </li>)}
      </ul>
      {footer && <div className={footerCell}>{footer}</div>}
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
