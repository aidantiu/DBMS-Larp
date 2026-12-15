import { useQuery } from '@tanstack/react-query';
import { Cross2Icon, ReloadIcon } from '@radix-ui/react-icons';
import { scopeKey } from '../../lib/http';
import type { Server } from '../../lib/models';
import { ErrorState, LoadingRows, TimingBadge } from '../../components/ui';
import { useWorkspace } from '../../lib/workspace';
import { fetchLeaderboard, LEADERBOARD_LIMIT } from './api';
import { MatchSimulator } from './MatchSimulator';

export function LeaderboardDrawer({ server, open, onClose }: { server: Server; open: boolean; onClose: () => void }) {
  const { scope, user } = useWorkspace();
  const board = useQuery({
    queryKey: scopeKey(scope, 'leaderboard', server.id),
    queryFn: ({ signal }) => fetchLeaderboard(scope, server.id, signal),
    enabled: open,
    retry: false,
  });
  const players = board.data?.data.players ?? [];

  return <aside className="ws-drawer" id="leaderboard-drawer" aria-labelledby="leaderboard-title" hidden={!open}>
    <div className="ws-drawer-head">
      <div>
        <h2 id="leaderboard-title">Server leaderboard</h2>
        <p className="muted">Top {LEADERBOARD_LIMIT} in {server.name}. Higher MMR first, then higher user ID.</p>
      </div>
      <div className="ws-drawer-tools">
        <button type="button" className="icon-button" aria-label="Refresh leaderboard" onClick={() => void board.refetch()} disabled={board.isFetching}><ReloadIcon /></button>
        <button type="button" className="icon-button ws-drawer-close" aria-label="Close leaderboard" onClick={onClose}><Cross2Icon /></button>
      </div>
    </div>
    <div className="ws-drawer-meta"><TimingBadge response={board.data} /></div>
    <div className="ws-drawer-body">
      {board.isPending ? <LoadingRows label="Loading leaderboard" />
        : board.isError ? <ErrorState error={board.error} title="Leaderboard unavailable" onRetry={() => void board.refetch()} />
        : players.length === 0 ? <div className="empty-state compact-empty"><h3>No ranked players yet</h3><p>Ranks appear after members have a rating in this server.</p></div>
        : <ol className="ws-board" aria-label={`Top ${players.length} players in ${server.name}`}>
          {players.map(player => <li key={player.id} className={player.id === user.id ? 'me' : undefined}>
            <span className="mono ws-board-rank">{String(player.rank).padStart(2, '0')}</span>
            <span className="ws-board-name">{player.name}{player.id === user.id && <small>You</small>}</span>
            <span className="mono">{player.mmr}</span>
          </li>)}
        </ol>}
    </div>
    <div className="ws-drawer-foot">
      <MatchSimulator key={`${scope.userId}:${scope.mode}:${server.id}`} serverId={server.id} serverName={server.name} players={players} disabled={board.isPending || board.isError} />
    </div>
  </aside>;
}
