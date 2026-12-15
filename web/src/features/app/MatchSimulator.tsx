import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { CheckCircledIcon, LightningBoltIcon, ReloadIcon } from '@radix-ui/react-icons';
import { errorMessage, scopeKey, type ApiResponse, type RequestScope } from '../../lib/http';
import type { Id, MatchResult, RankedPlayer } from '../../lib/models';
import { Modal, TimingBadge } from '../../components/ui';
import { useWorkspace } from '../../lib/workspace';
import { postMatch, restoreLatestMessages } from './api';
import { buildMatchRequest, clearAttempt, isDefinitiveFailure, loadAttempt, saveAttempt, startAttempt, TEAM_SIZE, topTenTeams, type MatchAttempt, type Team } from './matchAttempts';

const MINIMUM_PLAYERS = TEAM_SIZE * 2;

function invalidateAfterMatch(client: QueryClient, scope: RequestScope, serverId: Id) {
  void restoreLatestMessages(client, scopeKey(scope, 'messages'));
  void client.invalidateQueries({ queryKey: scopeKey(scope, 'leaderboard', serverId) });
  void client.invalidateQueries({ queryKey: scopeKey(scope, 'rank') });
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

export function MatchSimulator({ serverId, serverName, players, disabled }: {
  serverId: Id; serverName: string; players: readonly RankedPlayer[]; disabled: boolean;
}) {
  const { scope, isMock } = useWorkspace();
  const client = useQueryClient();
  const ids = useId();
  const alive = useRef(true);
  const [open, setOpen] = useState(false);
  const [assignment, setAssignment] = useState<Record<Id, Team>>({});
  const [winner, setWinner] = useState<Team | null>(null);
  const [attempt, setAttempt] = useState<MatchAttempt | null>(() => loadAttempt(scope.userId, serverId));
  const [failure, setFailure] = useState('');
  const [result, setResult] = useState<ApiResponse<MatchResult> | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const order = useMemo(() => players.map(player => player.id), [players]);
  const byId = useMemo(() => new Map(players.map(player => [player.id, player])), [players]);
  // Drop picks for players the latest leaderboard no longer lists.
  const picks = useMemo(() => Object.fromEntries(Object.entries(assignment).filter(([id]) => byId.has(id))) as Record<Id, Team>, [assignment, byId]);
  const counts: Record<Team, number> = { 1: 0, 2: 0 };
  for (const team of Object.values(picks)) counts[team] += 1;
  const built = buildMatchRequest(serverId, order, picks, winner);
  const sending = attempt?.status === 'sending';
  const locked = attempt !== null;
  const name = (id: Id) => byId.get(id)?.name ?? `User ${id}`;

  async function send(current: MatchAttempt) {
    // The request keeps the scope it started in; a late answer never edits a newer identity or mode.
    const requestScope = scope;
    const running: MatchAttempt = { ...current, status: 'sending', message: '' };
    saveAttempt(running);
    setAttempt(running);
    setFailure('');
    try {
      const response = await postMatch(requestScope, current.body, current.key);
      clearAttempt(current);
      invalidateAfterMatch(client, requestScope, serverId);
      if (!alive.current) return;
      setAttempt(null);
      setResult(response);
      setAssignment({});
      setWinner(null);
    } catch (error) {
      if (isDefinitiveFailure(error)) {
        clearAttempt(current);
        if (!alive.current) return;
        setAttempt(null);
        setFailure(errorMessage(error));
        return;
      }
      const unresolved: MatchAttempt = { ...current, status: 'unresolved', message: errorMessage(error) };
      saveAttempt(unresolved);
      if (alive.current) setAttempt(unresolved);
    }
  }

  function submit() {
    if (!built.ok || attempt) return;
    void send(startAttempt(scope.userId, scope.mode, built.body));
  }

  function discard() {
    if (attempt) clearAttempt(attempt);
    setAttempt(null);
    setFailure('');
  }

  function assign(id: Id, team: Team | '') {
    setAssignment(current => {
      const next = { ...current };
      if (team === '') delete next[id]; else next[id] = team;
      return next;
    });
  }

  const teamNames = (body: MatchAttempt['body'], index: 0 | 1) => body.teams[index].map(name).join(', ');

  return <>
    <button type="button" className="button simulate-button" onClick={() => { setResult(null); setOpen(true); }} disabled={disabled}>
      <LightningBoltIcon />Simulate match
    </button>
    <Modal open={open} onOpenChange={setOpen} title="Simulate match"
      description={`Choose two teams of five ranked members of ${serverName} and the winning team.${isMock ? ' Draft mock: ratings change by fixed synthetic deltas, not real Elo.' : ''}`}>
      {result ? <div className="match-result">
        <p className="match-status" role="status"><CheckCircledIcon /> Match committed. Leaderboard, rank badges and #match-results will refresh.</p>
        <div className="match-result-meta"><span className="mono">Match {result.data.id}</span><TimingBadge response={result} /></div>
        <p className="muted match-summary">{result.data.summary_message.content}</p>
        {([1, 2] as const).map(team => <section key={team} className="match-team-result" aria-label={`Team ${team} result`}>
          <h3>Team {team}{result.data.players.find(row => row.team === team && row.mmr_after > row.mmr_before) ? ' · winner' : ''}</h3>
          <ul>
            {result.data.players.filter(row => row.team === team).map(row => <li key={row.user_id}>
              <span>{name(row.user_id)}</span>
              <span className="mono">{row.mmr_before} → {row.mmr_after} ({signed(row.mmr_after - row.mmr_before)})</span>
            </li>)}
          </ul>
        </section>)}
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={() => setResult(null)}>Simulate another match</button>
          <button type="button" className="button" onClick={() => setOpen(false)}>Done</button>
        </div>
      </div>
      : players.length < MINIMUM_PLAYERS ? <div className="empty-state compact-empty">
        <h3>Not enough ranked members</h3>
        <p>{serverName} lists {players.length} ranked {players.length === 1 ? 'member' : 'members'}. A match needs ten distinct members.</p>
      </div>
      : <form className="match-form" onSubmit={event => { event.preventDefault(); submit(); }}>
        {attempt && <div className={`match-attempt ${attempt.status}`} role={attempt.status === 'unresolved' ? 'alert' : 'status'}>
          {attempt.status === 'sending'
            ? <strong>Sending match…</strong>
            : <>
              <strong>The last attempt did not finish cleanly</strong>
              <p>{attempt.message} The match may have been committed. Retrying sends the same teams, winner and Idempotency-Key, so it cannot be applied twice.</p>
            </>}
          <dl className="mono">
            <dt>Team 1</dt><dd>{teamNames(attempt.body, 0)}</dd>
            <dt>Team 2</dt><dd>{teamNames(attempt.body, 1)}</dd>
            <dt>Winner</dt><dd>Team {attempt.body.winner}</dd>
            <dt>Key</dt><dd>{attempt.key} · first sent in mode {attempt.mode}</dd>
          </dl>
          {attempt.status === 'unresolved' && <div className="modal-actions">
            <button type="button" className="button" onClick={() => void send(attempt)}><ReloadIcon />Retry same match</button>
            <button type="button" className="button secondary" onClick={discard}>Discard attempt and edit</button>
          </div>}
          {attempt.status === 'unresolved' && <p className="muted attempt-warning">Discarding forgets this key. If the match did commit, a new attempt applies a second match.</p>}
        </div>}
        {failure && <p className="field-error" role="alert">The match was rejected and nothing was committed. {failure}</p>}
        <fieldset className="team-picker" disabled={locked}>
          <legend>Teams</legend>
          <div className="team-toolbar">
            <span className="mono" aria-live="polite">Team 1 {counts[1]}/{TEAM_SIZE} · Team 2 {counts[2]}/{TEAM_SIZE}</span>
            <button type="button" className="button secondary compact" onClick={() => setAssignment(topTenTeams(order))}>Fill from top ten</button>
            <button type="button" className="button quiet compact" onClick={() => { setAssignment({}); setWinner(null); }}>Clear</button>
          </div>
          <ul className="team-rows">
            {players.map(player => {
              const team = picks[player.id];
              return <li key={player.id}>
                <span className="mono rank-cell">#{player.rank}</span>
                <span className="player-name">{player.name}</span>
                <span className="mono mmr-cell">{player.mmr}</span>
                <select aria-label={`Team for ${player.name}`} value={team ?? ''} onChange={event => assign(player.id, event.target.value === '' ? '' : Number(event.target.value) as Team)}>
                  <option value="">Not playing</option>
                  {([1, 2] as const).map(option => <option key={option} value={option} disabled={team !== option && counts[option] >= TEAM_SIZE}>Team {option}</option>)}
                </select>
              </li>;
            })}
          </ul>
          {players.length >= 100 && <p className="muted team-note">Showing the top 100 ranked members.</p>}
        </fieldset>
        <fieldset className="winner-picker" disabled={locked}>
          <legend>Winner</legend>
          {([1, 2] as const).map(team => <label key={team}>
            <input type="radio" name={`${ids}-winner`} checked={winner === team} onChange={() => setWinner(team)} /> Team {team}
          </label>)}
        </fieldset>
        {!built.ok && !locked && <ul className="match-problems" id={`${ids}-problems`}>{built.problems.map(problem => <li key={problem}>{problem}</li>)}</ul>}
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={() => setOpen(false)}>Close</button>
          <button type="submit" className="button" disabled={!built.ok || locked} aria-describedby={`${ids}-problems`}>{sending ? 'Sending…' : 'Submit match'}</button>
        </div>
      </form>}
    </Modal>
  </>;
}
