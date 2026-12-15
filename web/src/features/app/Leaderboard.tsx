import { useQuery } from '@tanstack/react-query';
import { Cross2Icon, ReloadIcon } from '@radix-ui/react-icons';
import { motion } from 'motion/react';
import { scopeKey } from '../../lib/http';
import type { Server } from '../../lib/models';
import { Avatar } from '../../components/Avatar';
import { ErrorState, LoadingRows } from '../../components/ui';
import { useWorkspace } from '../../lib/workspace';
import { fetchLeaderboard } from './api';
import { MatchSimulator } from './MatchSimulator';
import './match.css';

export function LeaderboardDrawer({ server, open, onClose }: { server: Server; open: boolean; onClose: () => void }) {
  const { scope, user } = useWorkspace();
  const board = useQuery({
    queryKey: scopeKey(scope, 'leaderboard', server.id),
    queryFn: ({ signal }) => fetchLeaderboard(scope, server.id, signal),
    enabled: open,
    retry: false,
  });
  const players = board.data?.data.players ?? [];

  return <aside className="ws-drawer match-members" id="leaderboard-drawer" aria-labelledby="leaderboard-title" hidden={!open}>
    <div className="ws-drawer-head match-members-head">
      <h2 id="leaderboard-title">Leaderboard{players.length > 0 && <span className="mono"> — {players.length}</span>}</h2>
      <div className="ws-drawer-tools">
        <button type="button" className="icon-button" aria-label="Refresh leaderboard" title="Refresh" onClick={() => void board.refetch()} disabled={board.isFetching}><ReloadIcon /></button>
        <button type="button" className="icon-button ws-drawer-close" aria-label="Close leaderboard" title="Close" onClick={onClose}><Cross2Icon /></button>
      </div>
    </div>
    <div className="ws-drawer-body">
      {board.isPending ? <LoadingRows label="Loading leaderboard" />
        : board.isError ? <ErrorState error={board.error} title="Leaderboard unavailable" onRetry={() => void board.refetch()} />
        : players.length === 0 ? <div className="empty-state compact-empty"><h3>No ranked players yet</h3><p>Ranks appear after members have a rating in this server.</p></div>
        : <ol className="ws-board" aria-label={`Top ${players.length} players in ${server.name}`}>
          {players.map(player => <motion.li key={player.id} layout className="match-member" data-me={player.id === user.id}>
            <Avatar name={player.name} id={player.id} />
            <span className="match-member-text">
              <span className="match-member-name">{player.name}{player.id === user.id && <small>You</small>}</span>
              <span className="mono match-member-mmr">{player.mmr} MMR</span>
            </span>
            <span className="mono match-member-rank" aria-label={`Rank ${player.rank}`}>#{player.rank}</span>
          </motion.li>)}
        </ol>}
    </div>
    <div className="ws-drawer-foot">
      <MatchSimulator key={`${scope.userId}:${scope.mode}:${server.id}`} serverId={server.id} serverName={server.name} players={players} disabled={board.isPending || board.isError} />
    </div>
  </aside>;
}
