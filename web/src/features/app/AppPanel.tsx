import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, Navigate, useParams } from 'react-router-dom';
import { DotsHorizontalIcon } from '@radix-ui/react-icons';
import { scopeKey } from '../../lib/http';
import { isId, type Channel, type Server } from '../../lib/models';
import { ErrorState, LoadingRows } from '../../components/ui';
import { useWorkspace } from '../../lib/workspace';
import { defaultChannel, fetchChannels, fetchRank, fetchServerPage, mergeServers } from './api';
import { ChatPane } from './ChatPane';
import { LeaderboardDrawer } from './Leaderboard';
import './app.css';

function channelPath(serverId: string, channelId: string) {
  return `/app/servers/${serverId}/channels/${channelId}`;
}

function Frame({ rail, sidebar, children, drawer }: { rail: ReactNode; sidebar: ReactNode; children: ReactNode; drawer?: ReactNode }) {
  return <div className="ws">
    {rail}
    {sidebar}
    {children}
    {drawer}
  </div>;
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return <main className="ws-chat ws-notice" aria-labelledby="notice-title">
    <div className="ws-notice-body"><h1 id="notice-title">{title}</h1>{children}</div>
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
  const { scope, user, changeUser } = useWorkspace();
  const rank = useQuery({
    queryKey: scopeKey(scope, 'rank', server?.id, user.id),
    queryFn: ({ signal }) => fetchRank(scope, server!.id, user.id, signal),
    enabled: server !== undefined,
    retry: false,
  });
  return <section className="ws-profile" aria-label="Current demo user">
    <strong>{user.name}</strong>
    <p className="muted" aria-live="polite">
      {!server ? 'No server selected'
        : rank.isPending ? 'Loading rank…'
        : rank.isError ? 'Rank unavailable in this server'
        : `Rank ${rank.data.data.rank} · ${rank.data.data.mmr} MMR`}
    </p>
    {server && <small className="muted">in {server.name}</small>}
    <button type="button" className="button quiet compact" onClick={changeUser}>Change demo user</button>
  </section>;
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
    {groups.map(([category, items]) => <div key={category} className="ws-channel-group">
      <h2>{category || 'Channels'}</h2>
      <ul>{items.map(channel => <li key={channel.id}>
        <Link to={channelPath(server.id, channel.id)} aria-current={channel.id === activeId ? 'page' : undefined}># {channel.name}</Link>
      </li>)}</ul>
    </div>)}
  </nav>;
}

function Sidebar({ title, server, children }: { title: string; server?: Server; children?: ReactNode }) {
  const { isMock } = useWorkspace();
  return <aside className="ws-sidebar" aria-label="Server navigation">
    <h2 className="ws-server-name">{title}</h2>
    <div className="ws-sidebar-main">{children}</div>
    <Profile server={server} />
    <p className="ws-attribution muted">
      {isMock && <>Synthetic draft data · </>}Demo identity only · <a href="https://oracleselixir.com/" target="_blank" rel="noreferrer">Oracle&apos;s Elixir</a> / <a href="https://lol.fandom.com/" target="_blank" rel="noreferrer">Leaguepedia</a> attribution
    </p>
  </aside>;
}

function ServerView({ server, channelId, rail }: { server: Server; channelId?: string; rail: ReactNode }) {
  const { scope } = useWorkspace();
  const [drawerOpen, setDrawerOpen] = useState(() => window.matchMedia?.('(min-width: 1180px)').matches ?? false);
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
  } else main = <ChatPane key={active.id} server={server} channel={active} leaderboardOpen={drawerOpen} onToggleLeaderboard={() => setDrawerOpen(open => !open)} />;

  return <Frame rail={rail}
    sidebar={<Sidebar title={server.name} server={server}>
      {channels.isPending ? <LoadingRows label="Loading channels" /> : list && list.length > 0 ? <ChannelList server={server} channels={list} activeId={active?.id} /> : null}
    </Sidebar>}
    drawer={<LeaderboardDrawer server={server} open={drawerOpen} onClose={() => setDrawerOpen(false)} />}>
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
      : bare(<Notice title="No server memberships"><p className="muted">This demo user is not a member of any server, so there are no channels to show.</p></Notice>);
  }
  if (!isId(serverId)) {
    return bare(<Notice title="Server link not valid"><p>“{serverId}” is not a valid server ID. Nothing was opened in its place.</p><Link className="button" to="/app">Open my first server</Link></Notice>);
  }
  if (linked) return <ServerView key={linked.id} server={linked} channelId={channelId} rail={rail} />;
  if (isFetchNextPageError) return bare(<Notice title="Could not finish checking memberships"><ErrorState error={servers.error} onRetry={() => void fetchNextPage()} /></Notice>);
  if (searching) return bare(<Notice title="Checking memberships"><LoadingRows label="Looking for this server in your memberships" /></Notice>);
  return bare(<Notice title="Server link not available">
    <p>Server {serverId} is not one of this demo user&apos;s memberships. Nothing was opened in its place.</p>
    <Link className="button" to="/app">Open my first server</Link>
  </Notice>);
}

export function AppPanel() {
  const { scope } = useWorkspace();
  // Local state, drafts and in-flight results belong to exactly one user and mode.
  return <AppWorkspace key={`${scope.userId}:${scope.mode}`} />;
}
