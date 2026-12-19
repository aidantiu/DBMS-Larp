import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, Navigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDownIcon, Cross2Icon, DotsHorizontalIcon, GearIcon } from '@radix-ui/react-icons';
import { Avatar } from '../../components/Avatar';
import { scopeKey } from '../../lib/http';
import { isId, type Channel, type Server } from '../../lib/models';
import { usePreferences } from '../../lib/preferences';
import { ErrorState, LoadingRows } from '../../components/ui';
import { useWorkspace } from '../../lib/workspace';
import { defaultChannel, fetchChannels, fetchRank, fetchServerPage, mergeServers } from './api';
import { colors, transition as colorTransition, ui } from '../../lib/styles';
import { chatHead, chatMain, chatTitle, ChatPane, NavigationButton, NavigationContext, thinScroll } from './ChatPane';
import { LeaderboardDrawer } from './Leaderboard';

const MOBILE_NAV_QUERY = '(max-width: 820px)';

const motionOff = 'motion-reduce:duration-0 no-motion:duration-0';
const slideMotion = `ease-out [transition-duration:200ms,0s] [transition-delay:0s,200ms] data-[open=true]:[transition-delay:0s,0s] motion-reduce:[transition-duration:0s,0s] motion-reduce:[transition-delay:0s,0s] no-motion:[transition-duration:0s,0s] no-motion:[transition-delay:0s,0s]`;
/** Desktop: a 30px title bar over the rail and one rounded, bordered container (sidebar, chat, leaderboard). */
const frame = `grid h-dvh grid-cols-[64px_220px_minmax(0,1fr)_auto] grid-rows-[30px_minmax(0,1fr)] overflow-hidden text-sm max-[821px]:flex ${colors.canvas} ${colors.text}`;
const titleBar = `col-span-full min-w-0 truncate px-4 text-center text-[13px] leading-[30px] font-medium select-none max-[821px]:hidden ${colors.canvas} ${colors.text}`;
const navPanel = `contents ${colors.sidebar} [transition-property:translate,visibility] ${slideMotion}
  max-[821px]:invisible max-[821px]:fixed max-[821px]:inset-y-0 max-[821px]:left-0 max-[821px]:z-40 max-[821px]:flex max-[821px]:w-[min(304px,88vw)] max-[821px]:-translate-x-full
  max-[821px]:data-[open=true]:visible max-[821px]:data-[open=true]:translate-x-0`;
const navScrim = `hidden [transition-property:opacity,visibility] ${slideMotion} ${colors.overlay}
  max-[821px]:pointer-events-none max-[821px]:invisible max-[821px]:fixed max-[821px]:inset-0 max-[821px]:z-35 max-[821px]:block max-[821px]:opacity-0
  max-[821px]:data-[open=true]:pointer-events-auto max-[821px]:data-[open=true]:visible max-[821px]:data-[open=true]:opacity-100`;
const drawerScrim = `fixed inset-0 z-29 hidden opacity-100 transition-opacity duration-200 ease-out starting:opacity-0 max-[1180px]:block ${motionOff} ${colors.overlay}`;
const closeButtonStyle = `${ui.iconButton} ${colors.menu}`;
const linkButton = `${ui.button} hover:bg-[#4752c4]`;
const serverText = 'text-[#dbdee3] light:text-[#313338] night:text-[#d7dce9] onyx:text-[#dedee4]';
/** 40px rounded squares centred in the 64px rail; the pill sits on the rail's left edge, 12px out from the icon. */
const serverLink = `relative grid size-10 shrink-0 place-items-center rounded-xl! border-0 p-0 text-[13px] [&_svg]:size-5 leading-none font-semibold [transition-property:background-color,color]! duration-200 ${motionOff}
  before:absolute before:top-1/2 before:-left-3 before:h-5 before:w-1 before:-translate-y-1/2 before:scale-y-0 before:rounded-r-full before:content-[''] before:transition-transform before:duration-200 motion-reduce:before:duration-0 no-motion:before:duration-0
  before:bg-[#f2f3f5] light:before:bg-[#202127] night:before:bg-[#eff1fa] onyx:before:bg-[#f4f4f7] disabled:opacity-50!`;
const serverIdle = `${colors.surface} ${serverText} not-disabled:hover:bg-[#5865f2] not-disabled:hover:text-white not-disabled:hover:before:scale-y-100 focus-visible:bg-[#5865f2] focus-visible:text-white`;
const serverCurrent = 'bg-[#5865f2] text-white before:h-10 before:scale-y-100';
const hoverInk = 'not-disabled:hover:text-[#f2f3f5] light:not-disabled:hover:text-[#202127] night:not-disabled:hover:text-[#eff1fa] onyx:not-disabled:hover:text-[#f4f4f7]';
const channelLink = `block h-8 truncate rounded-lg px-2 py-1.5 text-[15px] leading-5 font-medium ${colorTransition}`;
const channelIdle = `${colors.muted} ${colors.hoverSurface} hover:text-[#dbdee3] light:hover:text-[#313338] night:hover:text-[#d7dce9] onyx:hover:text-[#dedee4]`;
const channelCurrent = `${colors.selected} ${colors.ink}`;
const noticeBody = 'grid max-w-[560px] content-start justify-items-start gap-3 overflow-y-auto px-4 py-6 max-[821px]:px-2 max-[821px]:py-4 [&>*]:w-full [&>a]:w-auto [&_p]:m-0';

function channelPath(serverId: string, channelId: string) {
  return `/app/servers/${serverId}/channels/${channelId}`;
}

function Frame({ title, rail, sidebar, children, drawer }: { title: string; rail: ReactNode; sidebar: ReactNode; children: ReactNode; drawer?: ReactNode }) {
  const [navOpen, setNavOpen] = useState(false);
  const navActive = useRef(false);
  const nav = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  const openNavigation = useCallback(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    navActive.current = true;
    setNavOpen(true);
  }, []);
  const closeNavigation = useCallback(() => {
    navActive.current = false;
    setNavOpen(false);
    opener.current?.focus();
    opener.current = null;
  }, []);

  useEffect(() => { if (navOpen) closeButton.current?.focus(); }, [navOpen]);

  // The panel only exists as an overlay on narrow screens; growing past that breakpoint resets it.
  useEffect(() => {
    const query = window.matchMedia?.(MOBILE_NAV_QUERY);
    if (!query) return;
    const onChange = () => { if (!query.matches) { navActive.current = false; setNavOpen(false); opener.current = null; } };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!navOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (!navActive.current || document.querySelector('[role="dialog"]')) return;
      if (event.key === 'Escape') { event.preventDefault(); closeNavigation(); return; }
      if (event.key !== 'Tab' || !nav.current) return;
      const focusable = [...nav.current.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)')].filter(element => element.offsetParent !== null);
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (!nav.current.contains(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    function containFocus(event: FocusEvent) {
      if (!navActive.current || document.querySelector('[role="dialog"]') || !nav.current) return;
      if (event.target instanceof Node && !nav.current.contains(event.target)) closeButton.current?.focus();
    }
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', containFocus);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', containFocus);
    };
  }, [navOpen, closeNavigation]);

  function onClick(event: MouseEvent<HTMLDivElement>) {
    if (navOpen && event.target instanceof Element && event.target.closest('a')) closeNavigation();
  }

  return <NavigationContext.Provider value={{ open: navOpen, openNavigation }}>
    <div className={frame}>
      <div className={titleBar} aria-hidden="true">{title}</div>
      <div className={navPanel} id="ws-nav" ref={nav} data-open={navOpen} onClick={onClick}>
        {rail}
        {sidebar}
        <button type="button" ref={closeButton} className={`${closeButtonStyle} absolute top-2 left-[calc(100%+8px)] min-[821px]:hidden`} aria-label="Close servers and channels" title="Close servers and channels" onClick={closeNavigation}><Cross2Icon /></button>
      </div>
      <div className={navScrim} data-open={navOpen} aria-hidden="true" onClick={closeNavigation} />
      {children}
      {drawer}
    </div>
  </NavigationContext.Provider>;
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return <main className={chatMain} aria-labelledby="notice-title">
    <header className={chatHead}>
      <NavigationButton />
      <h1 id="notice-title" className={chatTitle}>{title}</h1>
    </header>
    <div className={noticeBody}>{children}</div>
  </main>;
}

function ServerRail({ servers, activeId, hasMore, loadingMore, onLoadMore }: {
  servers: readonly Server[]; activeId?: string; hasMore: boolean; loadingMore: boolean; onLoadMore: () => void;
}) {
  return <nav className={`flex min-h-0 flex-[0_0_64px] flex-col items-center gap-2 overflow-y-auto pt-2 pb-20 [scrollbar-width:none]! [&::-webkit-scrollbar]:hidden ${colors.rail}`} aria-label="Servers">
    {servers.map(server => <Link key={server.id} to={`/app/servers/${server.id}`} className={`${serverLink} ${server.id === activeId ? serverCurrent : serverIdle}`} aria-label={server.name} title={server.name}
      aria-current={server.id === activeId ? 'page' : undefined}>{server.name.trim().slice(0, 3).toUpperCase() || '?'}</Link>)}
    {hasMore && <button type="button" className={`${serverLink} ${serverIdle}`} aria-label="Load more servers" title="Load more servers" onClick={onLoadMore} disabled={loadingMore}><DotsHorizontalIcon /></button>}
  </nav>;
}

function Profile({ server }: { server?: Server }) {
  const { scope, user, isMock } = useWorkspace();
  const { openSettings } = usePreferences();
  const rank = useQuery({
    queryKey: scopeKey(scope, 'rank', server?.id, user.id),
    queryFn: ({ signal }) => fetchRank(scope, server!.id, user.id, signal),
    enabled: server !== undefined,
    retry: false,
  });
  // Floats 8px in from the window over rail + sidebar; the extra 1px offsets the sidebar's left border on desktop.
  return <section className={`relative mr-2 mb-2 -ml-14 flex min-h-[52px] shrink-0 items-center gap-2 rounded-lg border px-2 py-0.5 min-[821px]:-ml-[57px] ${colors.profile} ${colors.border}`} aria-label="Current user">
    <Avatar name={user.name} id={user.id} size="sm" />
    <div className="flex min-w-0 flex-1 flex-col">
      <strong className={`truncate text-sm leading-[18px] font-semibold ${colors.ink}`} title={user.name}>{user.name}</strong>
      <span className={`truncate text-xs leading-[15px] ${colors.muted}`} aria-live="polite">
        {!server ? 'No server selected'
          : rank.isPending ? 'Loading rank…'
          : rank.isError ? 'Rank unavailable'
          : `Rank ${rank.data.data.rank} · ${rank.data.data.mmr} MMR`}
      </span>
      <span className={`flex items-center gap-1 text-[11px] leading-[13px] before:size-1.5 before:rounded-full before:content-[''] ${isMock ? 'before:bg-[#e8bc70] light:before:bg-[#845b12]' : 'before:bg-[#64cf94] light:before:bg-[#227849]'} ${colors.muted}`} data-status={isMock ? 'demo' : 'online'}>{isMock ? 'Local demo' : 'Gateway online'}</span>
    </div>
    <button type="button" className={`${ui.iconButton} rounded-lg!`} aria-label="User settings" title="User settings" onClick={() => openSettings()}><GearIcon /></button>
  </section>;
}

function ChannelCategory({ serverId, category, items, activeId }: { serverId: string; category: string; items: readonly Channel[]; activeId?: string }) {
  const { animationsEnabled } = usePreferences();
  const [open, setOpen] = useState(true);
  const listId = useId();
  const transition = { type: 'tween', ease: 'easeOut', duration: animationsEnabled ? 0.2 : 0 } as const;
  return <div className="not-first:mt-4">
    <h2 className="m-0 text-[13px] tracking-[0]">
      <button type="button" className={`flex min-h-6 w-full items-center gap-0.5 border-0 bg-transparent px-1 py-0 text-left text-[13px] leading-4 font-medium ${colorTransition} ${colors.muted} ${hoverInk}`} aria-expanded={open} aria-controls={listId} onClick={() => setOpen(value => !value)}>
        <ChevronDownIcon aria-hidden="true" className={`size-3 shrink-0 transition-transform duration-200 ${motionOff} ${open ? '' : '-rotate-90'}`} />{category || 'Channels'}
      </button>
    </h2>
    <AnimatePresence initial={false}>
      {open && <motion.ul key="list" id={listId} className="m-0 list-none p-0" style={{ overflow: 'hidden' }}
        initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={transition}>
        {items.map(channel => <li key={channel.id} className="mt-0.5">
          <Link to={channelPath(serverId, channel.id)} className={`${channelLink} ${channel.id === activeId ? channelCurrent : channelIdle}`} aria-current={channel.id === activeId ? 'page' : undefined}><span className={`mr-1 align-top text-[20px] leading-5 font-normal ${colors.muted}`}>#</span> {channel.name}</Link>
        </li>)}
      </motion.ul>}
    </AnimatePresence>
  </div>;
}

function ChannelList({ server, channels, activeId }: { server: Server; channels: readonly Channel[]; activeId?: string }) {
  const groups = useMemo(() => {
    const map = new Map<string, Channel[]>();
    for (const channel of channels) {
      const category = channel.category ?? '';
      const group = map.get(category);
      if (group) group.push(channel);
      else map.set(category, [channel]);
    }
    return [...map];
  }, [channels]);
  return <nav aria-label={`Channels in ${server.name}`}>
    {groups.map(([category, items]) => <ChannelCategory key={category} serverId={server.id} category={category} items={items} activeId={activeId} />)}
  </nav>;
}

function Sidebar({ title, server, children }: { title: string; server?: Server; children?: ReactNode }) {
  // Desktop: the top-left of the rounded container. Its border sits inside the 220px box so chat starts exactly at its right edge.
  return <aside className={`flex min-h-0 min-w-0 flex-1 flex-col min-[821px]:rounded-tl-xl min-[821px]:border-t min-[821px]:border-l ${colors.sidebar} ${colors.border}`} aria-label="Server navigation">
    <header className={`flex h-12 shrink-0 items-center border-b px-4 ${colors.border}`}><h2 className={`m-0 min-w-0 truncate text-[16px] leading-5 font-semibold tracking-[0] ${colors.ink}`}>{title}</h2></header>
    <div className={`flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 pt-2 pb-4 ${thinScroll}`}>
      {children}
      <footer aria-label="Data attribution" className={`mt-auto px-2 text-[11px] leading-4 ${colors.muted}`}>
        Data: <a className="hover:underline" href="https://oracleselixir.com/" target="_blank" rel="noreferrer">Oracle’s Elixir</a>
        {' · '}<a className="hover:underline" href="https://lol.fandom.com/" target="_blank" rel="noreferrer">Leaguepedia</a>
      </footer>
    </div>
    <Profile server={server} />
  </aside>;
}

function ServerView({ server, channelId, rail }: { server: Server; channelId?: string; rail: ReactNode }) {
  const { scope } = useWorkspace();
  const [drawerOpen, setDrawerOpen] = useState(() => window.matchMedia?.('(min-width: 1180px)').matches ?? false);
  useEffect(() => {
    const desktop = window.matchMedia?.('(min-width: 1180px)');
    if (!desktop) return;
    const resize = () => setDrawerOpen(desktop.matches);
    desktop.addEventListener('change', resize);
    return () => desktop.removeEventListener('change', resize);
  }, []);
  const channels = useQuery({
    queryKey: scopeKey(scope, 'channels', server.id),
    queryFn: ({ signal }) => fetchChannels(scope, server.id, signal),
    retry: false,
  });
  const list = channels.data?.data.channels;
  const active = list?.find(channel => channel.id === channelId);
  const fallback = list ? defaultChannel(list) : undefined;

  let main: ReactNode;
  if (channels.isPending) main = <Notice title="Loading channels"><LoadingRows label="Loading channels" /></Notice>;
  else if (channels.isError) main = <Notice title="Channels unavailable"><ErrorState error={channels.error} onRetry={() => void channels.refetch()} /></Notice>;
  else if (!list || list.length === 0) main = <Notice title="No channels"><p className={colors.muted}>{server.name} has no channels yet.</p></Notice>;
  else if (channelId === undefined) return <Navigate to={channelPath(server.id, fallback!.id)} replace />;
  else if (!isId(channelId) || !active) {
    main = <Notice title="Channel link not available">
      <p>{isId(channelId) ? `Channel ${channelId} is not part of ${server.name}.` : `“${channelId}” is not a valid channel ID.`} Nothing was opened in its place.</p>
      <Link className={linkButton} to={channelPath(server.id, fallback!.id)}>Open #{fallback!.name}</Link>
    </Notice>;
  } else main = <ChatPane key={active.id} channel={active} leaderboardOpen={drawerOpen} onToggleLeaderboard={() => setDrawerOpen(open => !open)} />;

  return <Frame title={server.name} rail={rail}
    sidebar={<Sidebar title={server.name} server={server}>
      {channels.isPending ? <LoadingRows label="Loading channels" /> : list && list.length > 0 ? <ChannelList server={server} channels={list} activeId={active?.id} /> : null}
    </Sidebar>}
    drawer={<>
      {drawerOpen && <div className={drawerScrim} aria-hidden="true" onClick={() => setDrawerOpen(false)} />}
      <LeaderboardDrawer server={server} open={drawerOpen} onClose={() => setDrawerOpen(false)} />
    </>}>
    {main}
  </Frame>;
}

function AppWorkspace() {
  const { scope } = useWorkspace();
  const { serverId, channelId } = useParams();
  const servers = useInfiniteQuery({
    queryKey: scopeKey(scope, 'servers'),
    queryFn: ({ pageParam, signal }) => fetchServerPage(scope, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: last => last.data.next_after,
    retry: false,
  });
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = servers;
  const list = useMemo(() => mergeServers((servers.data?.pages ?? []).map(page => page.data)), [servers.data]);
  const linked = serverId !== undefined && isId(serverId) ? list.find(server => server.id === serverId) : undefined;
  const searching = serverId !== undefined && isId(serverId) && linked === undefined && hasNextPage;

  // Resolve a deep link by walking membership pages until it is found or the list ends.
  useEffect(() => {
    if (searching && !isFetchingNextPage && !isFetchNextPageError) void fetchNextPage();
  }, [searching, isFetchingNextPage, isFetchNextPageError, fetchNextPage, list.length]);

  const rail = <ServerRail servers={list} activeId={linked?.id} hasMore={Boolean(hasNextPage)} loadingMore={isFetchingNextPage} onLoadMore={() => void fetchNextPage()} />;
  const bare = (main: ReactNode) => <Frame title="Servers" rail={rail} sidebar={<Sidebar title="Servers" />}>{main}</Frame>;

  if (servers.isPending) return bare(<Notice title="Loading your servers"><LoadingRows label="Loading server memberships" /></Notice>);
  if (servers.data === undefined) return bare(<Notice title="Servers unavailable"><ErrorState error={servers.error} onRetry={() => void servers.refetch()} /></Notice>);
  if (serverId === undefined) {
    return list.length > 0 ? <Navigate to={`/app/servers/${list[0].id}`} replace />
      : bare(<Notice title="No server memberships"><p className={colors.muted}>This player is not a member of any server, so there are no channels to show.</p></Notice>);
  }
  if (!isId(serverId)) {
    return bare(<Notice title="Server link not valid"><p>“{serverId}” is not a valid server ID. Nothing was opened in its place.</p><Link className={linkButton} to="/app">Open my first server</Link></Notice>);
  }
  if (linked) return <ServerView key={linked.id} server={linked} channelId={channelId} rail={rail} />;
  if (isFetchNextPageError) return bare(<Notice title="Could not finish checking memberships"><ErrorState error={servers.error} onRetry={() => void fetchNextPage()} /></Notice>);
  if (searching) return bare(<Notice title="Checking memberships"><LoadingRows label="Looking for this server in your memberships" /></Notice>);
  return bare(<Notice title="Server link not available">
    <p>Server {serverId} is not one of this player&apos;s memberships. Nothing was opened in its place.</p>
    <Link className={linkButton} to="/app">Open my first server</Link>
  </Notice>);
}

export function AppPanel() {
  const { scope } = useWorkspace();
  // Local state, drafts and in-flight results belong to exactly one user and mode.
  return <AppWorkspace key={`${scope.userId}:${scope.mode}`} />;
}
