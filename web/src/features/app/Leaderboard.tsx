import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Cross2Icon, ReloadIcon } from '@radix-ui/react-icons';
import { motion } from 'motion/react';
import { scopeKey } from '../../lib/http';
import type { RankedPlayer, Server } from '../../lib/models';
import { Avatar } from '../../components/Avatar';
import { ErrorState, LoadingRows } from '../../components/ui';
import { colors, ui } from '../../lib/styles';
import { useWorkspace } from '../../lib/workspace';
import { fetchChannels, fetchLatestMessages, fetchLeaderboard, LIVE_BOARD_MS, MATCH_RESULTS_CHANNEL, parseMatchSummary } from './api';
import { MatchSimulator } from './MatchSimulator';

/**
 * A members list docked at 240px on wide screens; below 1180px it floats over the chat, under the desktop title bar.
 * Enters with a 200ms fade-slide.
 */
const drawer = `flex min-h-0 w-60 flex-col border-l min-[821px]:border-t ${colors.surface} ${colors.border} transition-[opacity,translate] duration-200 ease-out starting:translate-x-4 starting:opacity-0 motion-reduce:duration-0 no-motion:duration-0 [&[hidden]]:hidden max-[1179px]:fixed max-[821px]:top-0 min-[821px]:max-[1179px]:top-[30px] max-[1179px]:bottom-0 max-[1179px]:right-0 max-[1179px]:z-30 max-[1179px]:w-[min(320px,88vw)] max-[1179px]:shadow-[-8px_0_24px_rgba(0,0,0,0.64)] light:max-[1179px]:shadow-[-8px_0_24px_rgba(0,0,0,0.44)]`;
const head = `flex h-12 flex-none items-center justify-between gap-2 border-b pr-2 pl-4 ${colors.border}`;
const title = `m-0 truncate text-[13px] leading-5 font-medium ${colors.muted}`;
/** The document-level button radius outranks a plain utility, so the 8px scale needs the important flag. */
const iconButton = `${ui.iconButton} rounded-lg!`;
const row = `m-0 grid min-h-[42px] grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-[3px] ${colors.text}`;
const figures = `text-[12px] leading-4 tabular-nums ${colors.muted}`;
/** How long an MMR or rank change stays highlighted. */
const CHANGE_MS = 4000;
const TICKER_SIZE = 4;
const arrival = 'transition-[opacity,translate] duration-200 ease-out starting:-translate-y-2 starting:opacity-0 motion-reduce:duration-0 no-motion:duration-0';

interface Change { mmr: number; rank: number; at: number }

/** MMR and rank movement per player since the previous read, kept for CHANGE_MS. */
function useChanges(players: readonly RankedPlayer[]) {
  const previous = useRef<Map<string, RankedPlayer> | null>(null);
  const [changes, setChanges] = useState<ReadonlyMap<string, Change>>(() => new Map());
  useEffect(() => {
    if (players.length === 0) return;
    const before = previous.current;
    previous.current = new Map(players.map(player => [player.id, player]));
    if (!before) return;
    const now = Date.now();
    setChanges(current => {
      const next = new Map([...current].filter(([, change]) => now - change.at < CHANGE_MS));
      for (const player of players) {
        const old = before.get(player.id);
        if (old && (old.mmr !== player.mmr || old.rank !== player.rank)) next.set(player.id, { mmr: player.mmr - old.mmr, rank: old.rank - player.rank, at: now });
      }
      return next;
    });
  }, [players]);
  // Clears expired highlights even when no new read changes anything.
  useEffect(() => {
    const timer = window.setInterval(() => setChanges(current => {
      const now = Date.now();
      return [...current.values()].some(change => now - change.at >= CHANGE_MS) ? new Map([...current].filter(([, change]) => now - change.at < CHANGE_MS)) : current;
    }), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return changes;
}

/** The newest #match-results summaries in this server, as players play during a load test. */
function MatchTicker({ server }: { server: Server }) {
  const { scope } = useWorkspace();
  const channels = useQuery({
    queryKey: scopeKey(scope, 'channels', server.id),
    queryFn: ({ signal }) => fetchChannels(scope, server.id, signal),
    retry: false,
  });
  const results = channels.data?.data.channels.find(channel => channel.name === MATCH_RESULTS_CHANNEL);
  const feed = useQuery({
    queryKey: scopeKey(scope, 'match-ticker', results?.id),
    queryFn: ({ signal }) => fetchLatestMessages(scope, results!.id, TICKER_SIZE, signal),
    enabled: results !== undefined,
    refetchInterval: LIVE_BOARD_MS,
    retry: false,
  });
  if (!results) return null;
  const items = (feed.data?.data.messages ?? []).flatMap(message => {
    const summary = parseMatchSummary(message.content);
    return summary ? [{ message, summary }] : [];
  });
  return <section className={`flex-none border-b px-2 py-2 ${colors.border}`} aria-labelledby="match-ticker-title">
    <h3 id="match-ticker-title" className={`m-0 px-2 pb-1 text-[11px] leading-4 font-semibold tracking-wide uppercase ${colors.muted}`}>Recent matches</h3>
    {items.length === 0
      ? <p className={`m-0 px-2 text-[12px] ${colors.muted}`}>{feed.isPending ? 'Loading…' : 'No matches yet.'}</p>
      : <ol className="m-0 grid list-none gap-0.5 p-0" aria-live="polite">
        {items.map(({ message, summary }) => <li key={message.id} className={`grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-2 rounded-md px-2 py-1 text-[12px] leading-4 ${arrival}`}>
          <Avatar name={message.author.name} id={message.author.id} size="sm" />
          <span className={`truncate ${colors.text}`} title={message.content}><b className={colors.ink}>{message.author.name}</b>&apos;s team won</span>
          <span className={`tabular-nums ${colors.success}`}>+{summary.delta}</span>
        </li>)}
      </ol>}
  </section>;
}
const scroller = '[scrollbar-color:#3f4148_transparent] light:[scrollbar-color:#e2e2e5_transparent] night:[scrollbar-color:#272d3d_transparent] onyx:[scrollbar-color:#1f1f25_transparent]';

export function LeaderboardDrawer({ server, open, onClose }: { server: Server; open: boolean; onClose: () => void }) {
  const { scope, user } = useWorkspace();
  const board = useQuery({
    queryKey: scopeKey(scope, 'leaderboard', server.id),
    queryFn: ({ signal }) => fetchLeaderboard(scope, server.id, signal),
    enabled: open,
    refetchInterval: open ? LIVE_BOARD_MS : false,
    retry: false,
  });
  const players = board.data?.data.players ?? [];
  const changes = useChanges(players);

  return <aside className={drawer} id="leaderboard-drawer" aria-labelledby="leaderboard-title" hidden={!open}>
    <div className={head}>
      <h2 id="leaderboard-title" className={title}>Leaderboard{players.length > 0 && <span className="tabular-nums"> — {players.length}</span>}</h2>
      <div className="flex gap-0.5">
        <button type="button" className={iconButton} aria-label="Refresh leaderboard" title="Refresh" onClick={() => void board.refetch()} disabled={board.isFetching}><ReloadIcon /></button>
        <button type="button" className={`${iconButton} min-[1180px]:hidden`} aria-label="Close leaderboard" title="Close" onClick={onClose}><Cross2Icon /></button>
      </div>
    </div>
    {open && <MatchTicker server={server} />}
    <div className={`min-h-0 flex-1 overflow-y-auto p-2 ${scroller}`}>
      {board.isPending ? <LoadingRows label="Loading leaderboard" />
        : board.isError ? <ErrorState error={board.error} title="Leaderboard unavailable" onRetry={() => void board.refetch()} />
        : players.length === 0 ? <div className={`px-2 py-6 text-center text-[13px] ${colors.muted}`}><h3 className={colors.ink}>No ranked players yet</h3><p>Ranks appear after members have a rating in this server.</p></div>
        : <ol className="m-0 grid list-none gap-0.5 p-0" aria-label={`Top ${players.length} players in ${server.name}`}>
          {players.map(player => {
            const change = changes.get(player.id);
            const tone = change ? (change.mmr >= 0 ? colors.success : colors.danger) : '';
            return <motion.li key={player.id} layout className={`${row} ${change ? (change.mmr >= 0 ? colors.successSoft : colors.dangerSoft) : player.id === user.id ? colors.selected : colors.hoverSurface} transition-colors duration-200`} data-me={player.id === user.id}>
              <Avatar name={player.name} id={player.id} size="sm" />
              <span className="grid min-w-0">
                <span className={`truncate text-[15px] leading-5 font-medium ${colors.ink}`} data-player-name>{player.name}{player.id === user.id && <small className={`ml-2 text-[11px] font-medium ${colors.accentText}`}>You</small>}</span>
                <span className={figures}>{player.mmr} MMR{change && change.mmr !== 0 && <b className={`ml-1.5 font-semibold ${tone}`}>{change.mmr > 0 ? '+' : ''}{change.mmr}</b>}</span>
              </span>
              <span className={`text-right ${figures}`} aria-label={`Rank ${player.rank}`}>
                {change && change.rank !== 0 && <b className={`mr-1 font-semibold ${tone}`} aria-hidden="true">{change.rank > 0 ? '▲' : '▼'}{Math.abs(change.rank)}</b>}#{player.rank}
              </span>
            </motion.li>;
          })}
        </ol>}
    </div>
    <div className={`flex-none border-t p-2 ${colors.border}`}>
      <MatchSimulator key={`${scope.userId}:${scope.mode}:${server.id}`} serverId={server.id} serverName={server.name} players={players} disabled={board.isPending || board.isError} />
    </div>
  </aside>;
}
