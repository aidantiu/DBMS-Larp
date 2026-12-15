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
import './app.css';
import { ChatPane, NavigationButton, NavigationContext } from './ChatPane';
import { LeaderboardDrawer } from './Leaderboard';

const MOBILE_NAV_QUERY = '(max-width: 820px)';

function channelPath(serverId: string, channelId: string) {
  return `/app/servers/${serverId}/channels/${channelId}`;
}

function Frame({ rail, sidebar, children, drawer }: { rail: ReactNode; sidebar: ReactNode; children: ReactNode; drawer?: ReactNode }) {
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
    <div className="ws">
      <div className="ws-nav" id="ws-nav" ref={nav} data-open={navOpen} onClick={onClick}>
        {rail}
        {sidebar}
        <button type="button" ref={closeButton} className="icon-button ws-nav-close" aria-label="Close servers and channels" title="Close servers and channels" onClick={closeNavigation}><Cross2Icon /></button>
      </div>
      <div className="ws-scrim" data-open={navOpen} aria-hidden="true" onClick={closeNavigation} />
      {children}
      {drawer}
    </div>
  </NavigationContext.Provider>;
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return <main className="ws-chat ws-notice" aria-labelledby="notice-title">
    <header className="ws-chat-head">
      <NavigationButton />
      <h1 id="notice-title" className="ws-chat-title">{title}</h1>
    </header>
    <div className="ws-notice-body">{children}</div>
  </main>;
}

function ServerRail({ servers, activeId, hasMore, loadingMore, onLoadMore }: {
  servers: readonly Server[]; activeId?: string; hasMore: boolean; loadingMore: boolean; onLoadMore: () => void;
}) {
  return <nav className="ws-rail" aria-label="Servers">
    {servers.map(server => <Link key={server.id} to={`/app/servers/${server.id}`} className="ws-server" aria-label={server.name} title={server.name}
      aria-current={server.id === activeId ? 'page' : undefined}>{server.name.trim().slice(0, 3).toUpperCase() || '?'}</Link>)}
    {hasMore && <button type="button" className="ws-server more" aria-label="Load more servers" title="Load more servers" onClick={onLoadMore} disabled={loadingMore}><DotsHorizontalIcon /></button>}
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
  return <section className="ws-profile" aria-label="Current user">
    <Avatar name={user.name} id={user.id} className="ws-profile-avatar" />
    <div className="ws-profile-text">
      <strong title={user.name}>{user.name}</strong>
      <span className="ws-profile-rank" aria-live="polite">
        {!server ? 'No server selected'
          : rank.isPending ? 'Loading rank…'
          : rank.isError ? 'Rank unavailable'
          : `Rank ${rank.data.data.rank} · ${rank.data.data.mmr} MMR`}
      </span>
      <span className="ws-profile-status" data-status={isMock ? 'demo' : 'online'}>{isMock ? 'Local demo' : 'Gateway online'}</span>
    </div>
    <button type="button" className="icon-button" aria-label="User settings" title="User settings" onClick={() => openSettings()}><GearIcon /></button>
  </section>;
}

function ChannelCategory({ serverId, category, items, activeId }: { serverId: string; category: string; items: readonly Channel[]; activeId?: string }) {
  const { animationsEnabled } = usePreferences();
  const [open, setOpen] = useState(true);
  const listId = useId();
  const transition = { type: 'tween', ease: 'easeOut', duration: animationsEnabled ? 0.2 : 0 } as const;
  return <div className="ws-channel-group">
    <h2>
      <button type="button" className="ws-category" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(value => !value)}>
        <ChevronDownIcon aria-hidden="true" />{category || 'Channels'}
      </button>
    </h2>
    <AnimatePresence initial={false}>
      {open && <motion.ul key="list" id={listId} className="ws-channel-list" style={{ overflow: 'hidden' }}
        initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={transition}>
        {items.map(channel => <li key={channel.id}>
          <Link to={channelPath(serverId, channel.id)} aria-current={channel.id === activeId ? 'page' : undefined}># {channel.name}</Link>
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
  return <nav className="ws-channels" aria-label={`Channels in ${server.name}`}>
    {groups.map(([category, items]) => <ChannelCategory key={category} serverId={server.id} category={category} items={items} activeId={activeId} />)}
  </nav>;
}

function Sidebar({ title, server, children }: { title: string; server?: Server; children?: ReactNode }) {
  return <aside className="ws-sidebar" aria-label="Server navigation">
    <header className="ws-sidebar-head"><h2 className="ws-server-name">{title}</h2></header>
    <div className="ws-sidebar-main">{children}</div>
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
  else if (!list || list.length === 0) main = <Notice title="No channels"><p className="muted">{server.name} has no channels yet.</p></Notice>;
  else if (channelId === undefined) return <Navigate to={channelPath(server.id, fallback!.id)} replace />;
  else if (!isId(channelId) || !active) {
    main = <Notice title="Channel link not available">
      <p>{isId(channelId) ? `Channel ${channelId} is not part of ${server.name}.` : `“${channelId}” is not a valid channel ID.`} Nothing was opened in its place.</p>
      <Link className="button" to={channelPath(server.id, fallback!.id)}>Open #{fallback!.name}</Link>
    </Notice>;
  } else main = <ChatPane key={active.id} channel={active} leaderboardOpen={drawerOpen} onToggleLeaderboard={() => setDrawerOpen(open => !open)} />;

  return <Frame rail={rail}
    sidebar={<Sidebar title={server.name} server={server}>
      {channels.isPending ? <LoadingRows label="Loading channels" /> : list && list.length > 0 ? <ChannelList server={server} channels={list} activeId={active?.id} /> : null}
    </Sidebar>}
    drawer={<>
      {drawerOpen && <div className="ws-drawer-scrim" aria-hidden="true" onClick={() => setDrawerOpen(false)} />}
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
  const bare = (main: ReactNode) => <Frame rail={rail} sidebar={<Sidebar title="Servers" />}>{main}</Frame>;

  if (servers.isPending) return bare(<Notice title="Loading your servers"><LoadingRows label="Loading server memberships" /></Notice>);
  if (servers.data === undefined) return bare(<Notice title="Servers unavailable"><ErrorState error={servers.error} onRetry={() => void servers.refetch()} /></Notice>);
  if (serverId === undefined) {
    return list.length > 0 ? <Navigate to={`/app/servers/${list[0].id}`} replace />
      : bare(<Notice title="No server memberships"><p className="muted">This player is not a member of any server, so there are no channels to show.</p></Notice>);
  }
  if (!isId(serverId)) {
    return bare(<Notice title="Server link not valid"><p>“{serverId}” is not a valid server ID. Nothing was opened in its place.</p><Link className="button" to="/app">Open my first server</Link></Notice>);
  }
  if (linked) return <ServerView key={linked.id} server={linked} channelId={channelId} rail={rail} />;
  if (isFetchNextPageError) return bare(<Notice title="Could not finish checking memberships"><ErrorState error={servers.error} onRetry={() => void fetchNextPage()} /></Notice>);
  if (searching) return bare(<Notice title="Checking memberships"><LoadingRows label="Looking for this server in your memberships" /></Notice>);
  return bare(<Notice title="Server link not available">
    <p>Server {serverId} is not one of this player&apos;s memberships. Nothing was opened in its place.</p>
    <Link className="button" to="/app">Open my first server</Link>
  </Notice>);
}

export function AppPanel() {
  const { scope } = useWorkspace();
  // Local state, drafts and in-flight results belong to exactly one user and mode.
  return <AppWorkspace key={`${scope.userId}:${scope.mode}`} />;
}
