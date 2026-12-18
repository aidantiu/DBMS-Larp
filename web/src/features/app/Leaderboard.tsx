import { useQuery } from '@tanstack/react-query';
import { Cross2Icon, ReloadIcon } from '@radix-ui/react-icons';
import { motion } from 'motion/react';
import { scopeKey } from '../../lib/http';
import type { Server } from '../../lib/models';
import { Avatar } from '../../components/Avatar';
import { ErrorState, LoadingRows } from '../../components/ui';
import { colors, mono, transition } from '../../lib/styles';
import { useWorkspace } from '../../lib/workspace';
import { fetchLeaderboard } from './api';
import { MatchSimulator } from './MatchSimulator';

/** Docked at 240px on wide screens; below 1180px it floats over the chat. Enters with a 200ms fade-slide. */
const drawer = `flex min-h-0 w-60 flex-col border-l ${colors.sidebar} ${colors.border} transition-[opacity,translate] duration-200 ease-out starting:translate-x-4 starting:opacity-0 motion-reduce:duration-0 no-motion:duration-0 [&[hidden]]:hidden max-[1179px]:fixed max-[1179px]:inset-y-0 max-[1179px]:right-0 max-[1179px]:z-30 max-[1179px]:w-[min(320px,88vw)] max-[1179px]:shadow-[-8px_0_24px_rgba(0,0,0,0.64)] light:max-[1179px]:shadow-[-8px_0_24px_rgba(0,0,0,0.44)]`;
const head = `flex h-12 flex-none items-center justify-between gap-2 border-b pt-3.5 pr-3 pb-1.5 pl-4 ${colors.border}`;
const title = `m-0 truncate text-[12px] leading-[20px] font-semibold tracking-[.02em] uppercase ${colors.muted}`;
const iconButton = `inline-grid size-7 shrink-0 place-items-center rounded-md border-0 bg-transparent p-[5px] [&_svg]:size-5 [&_svg]:shrink-0 ${colors.muted} ${colors.hover} enabled:hover:text-[#f2f3f5] light:enabled:hover:text-[#202127] night:enabled:hover:text-[#eff1fa] onyx:enabled:hover:text-[#f4f4f7] ${transition}`;
const scroller = '[scrollbar-color:#303137_transparent] light:[scrollbar-color:#d9dbdf_transparent] night:[scrollbar-color:#2b3141_transparent] onyx:[scrollbar-color:#25252b_transparent]';

export function LeaderboardDrawer({ server, open, onClose }: { server: Server; open: boolean; onClose: () => void }) {
  const { scope, user } = useWorkspace();
  const board = useQuery({
    queryKey: scopeKey(scope, 'leaderboard', server.id),
    queryFn: ({ signal }) => fetchLeaderboard(scope, server.id, signal),
    enabled: open,
    retry: false,
  });
  const players = board.data?.data.players ?? [];

  return <aside className={drawer} id="leaderboard-drawer" aria-labelledby="leaderboard-title" hidden={!open}>
    <div className={head}>
      <h2 id="leaderboard-title" className={title}>Leaderboard{players.length > 0 && <span className={mono}> — {players.length}</span>}</h2>
      <div className="flex gap-0.5">
        <button type="button" className={iconButton} aria-label="Refresh leaderboard" title="Refresh" onClick={() => void board.refetch()} disabled={board.isFetching}><ReloadIcon /></button>
        <button type="button" className={`${iconButton} min-[1180px]:hidden`} aria-label="Close leaderboard" title="Close" onClick={onClose}><Cross2Icon /></button>
      </div>
    </div>
    <div className={`min-h-0 flex-1 overflow-y-auto px-2 pb-2 ${scroller}`}>
      {board.isPending ? <LoadingRows label="Loading leaderboard" />
        : board.isError ? <ErrorState error={board.error} title="Leaderboard unavailable" onRetry={() => void board.refetch()} />
        : players.length === 0 ? <div className={`px-2 py-6 text-center text-[13px] ${colors.muted}`}><h3 className={colors.ink}>No ranked players yet</h3><p>Ranks appear after members have a rating in this server.</p></div>
        : <ol className="m-0 list-none p-0" aria-label={`Top ${players.length} players in ${server.name}`}>
          {players.map(player => <motion.li key={player.id} layout className={`m-0 grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 rounded-md border-0 px-2 py-1.5 ${colors.text} ${player.id === user.id ? colors.selected : colors.hoverSurface}`} data-me={player.id === user.id}>
            <Avatar name={player.name} id={player.id} size="sm" />
            <span className="grid min-w-0 leading-tight">
              <span className={`truncate text-[15px] font-medium ${colors.ink}`} data-player-name>{player.name}{player.id === user.id && <small className={`ml-2 text-[11px] font-medium ${colors.accentText}`}>You</small>}</span>
              <span className={`${mono} text-xs ${colors.muted}`}>{player.mmr} MMR</span>
            </span>
            <span className={`${mono} text-xs ${colors.muted}`} aria-label={`Rank ${player.rank}`}>#{player.rank}</span>
          </motion.li>)}
        </ol>}
    </div>
    <div className={`flex-none border-t p-3 ${colors.border}`}>
      <MatchSimulator key={`${scope.userId}:${scope.mode}:${server.id}`} serverId={server.id} serverName={server.name} players={players} disabled={board.isPending || board.isError} />
    </div>
  </aside>;
}
