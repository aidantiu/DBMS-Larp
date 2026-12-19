import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { CheckCircledIcon, PlayIcon, ReloadIcon, ShuffleIcon } from '@radix-ui/react-icons';
import { motion } from 'motion/react';
import { errorMessage, scopeKey, type ApiResponse, type RequestScope } from '../../lib/http';
import type { Id, MatchRequest, MatchResult, RankedPlayer } from '../../lib/models';
import { Avatar } from '../../components/Avatar';
import { Modal, TimingBadge } from '../../components/ui';
import { usePreferences } from '../../lib/preferences';
import { colors, mono, transition, ui } from '../../lib/styles';
import { useWorkspace } from '../../lib/workspace';
import { postMatch, restoreLatestMessages } from './api';
import { buildMatchRequest, clearAttempt, isDefinitiveFailure, loadAttempt, saveAttempt, startAttempt, TEAM_SIZE, topTenTeams, type MatchAttempt, type Team } from './matchAttempts';
import { drawLineup, drawWinner, ORDER_STEPS, rouletteCandidate, shuffled, STEP_MS, TOTAL_STEPS } from './matchPlay';

const MINIMUM_PLAYERS = TEAM_SIZE * 2;
const TEAMS = [1, 2] as const;

const panel = 'grid min-w-0 gap-3.5';
const stage = 'grid grid-cols-2 gap-2.5 max-[560px]:grid-cols-1';
const actions = 'flex flex-wrap justify-end gap-2';
const note = `m-0 text-xs ${colors.muted}`;
const badge = `rounded-sm px-1.5 py-px text-[11px] leading-4 font-semibold whitespace-nowrap ${colors.accentSoft} ${colors.accentText}`;
const slot = `flex min-h-8 items-center gap-2 text-sm ${colors.text}`;
const slotName = 'min-w-0 truncate';
const legend = `p-0 text-xs font-semibold tracking-[.02em] uppercase ${colors.muted}`;
const inkTint4 = 'bg-[#f2f3f5]/4 light:bg-[#202127]/4 night:bg-[#eff1fa]/4 onyx:bg-[#f4f4f7]/4';
const inkTint6 = 'bg-[#f2f3f5]/6 light:bg-[#202127]/6 night:bg-[#eff1fa]/6 onyx:bg-[#f4f4f7]/6';
const inkTint10 = 'bg-[#f2f3f5]/10 light:bg-[#202127]/10 night:bg-[#eff1fa]/10 onyx:bg-[#f4f4f7]/10';
const errorBox = `m-0 grid gap-2 rounded-md p-3 text-[13px] ${colors.dangerSoft} ${colors.danger}`;
const errorText = `m-0 leading-normal ${colors.text}`;
const teamHeading = `m-0 text-[14px] font-semibold ${colors.ink}`;
const teamBox = (lit: boolean) => `min-w-0 rounded-md border p-2.5 ${transition} ${lit ? `border-[#5865f2] ${colors.accentSoft}` : `${colors.border} ${inkTint4}`}`;
const roulette = (lit: boolean, landed: boolean) => `grid min-h-8 place-items-center rounded-md text-[13px] font-semibold ${transition} ${landed ? 'bg-[#5865f2] text-white' : lit ? `${colors.accentSoft} ${colors.accentText}` : `${inkTint6} ${colors.muted}`}`;

/** The local demo's cosmetic preview. It exists only before the request is sent and is never a result. */
interface Preview { body: MatchRequest; order: Id[]; step: number }
interface Committed { response: ApiResponse<MatchResult>; winner: Team | null }

function invalidateAfterMatch(client: QueryClient, scope: RequestScope, serverId: Id) {
  void restoreLatestMessages(client, scopeKey(scope, 'messages'));
  void client.invalidateQueries({ queryKey: scopeKey(scope, 'leaderboard', serverId) });
  void client.invalidateQueries({ queryKey: scopeKey(scope, 'rank') });
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

/** The server's own result decides who won; an unexpected shape claims no winner. */
function winningTeam(match: MatchResult): Team | null {
  const gained = TEAMS.filter(team => match.players.some(row => row.team === team && row.mmr_after > row.mmr_before));
  return gained.length === 1 ? gained[0] : null;
}

function TeamColumn({ team, ids, name, state, badge: badgeText }: {
  team: Team; ids: readonly Id[]; name: (id: Id) => string; state?: 'lit' | 'landed' | 'pending'; badge?: string;
}) {
  return <section className={teamBox(state !== undefined)} data-team={team} data-state={state} aria-label={`Team ${team}`}>
    <header className="mb-2 flex items-center gap-2"><h3 className={teamHeading}>Team {team}</h3>{badgeText && <span className={badge}>{badgeText}</span>}<span className={`${mono} ml-auto text-xs ${colors.muted}`}>{ids.length}/{TEAM_SIZE}</span></header>
    <ul className="m-0 grid list-none gap-0.5 p-0">
      {Array.from({ length: TEAM_SIZE }, (_, index) => {
        const id = ids[index];
        return id === undefined
          ? <li key={`open-${index}`} className={`flex min-h-8 items-center gap-2 pl-8 text-[13px] ${colors.muted}`}>Open slot</li>
          : <motion.li key={id} className={slot} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <Avatar name={name(id)} id={id} size="2xs" /><span className={slotName}>{name(id)}</span>
          </motion.li>;
      })}
    </ul>
  </section>;
}

export function MatchSimulator({ serverId, serverName, players, disabled }: {
  serverId: Id; serverName: string; players: readonly RankedPlayer[]; disabled: boolean;
}) {
  const { scope, isMock } = useWorkspace();
  const { animationsEnabled } = usePreferences();
  const client = useQueryClient();
  const ids = useId();
  const alive = useRef(true);
  const phase = useRef<'idle' | 'preview' | 'sending' | 'unresolved' | 'committed'>('idle');
  const launchRef = useRef<(body: MatchRequest) => void>(() => undefined);
  const [open, setOpen] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [assignment, setAssignment] = useState<Record<Id, Team>>({});
  const [winner, setWinner] = useState<Team | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [attempt, setAttempt] = useState<MatchAttempt | null>(() => loadAttempt(scope.userId, serverId));
  const [failure, setFailure] = useState('');
  const [committed, setCommitted] = useState<Committed | null>(null);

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
  // The local demo may leave the winner to the draw; a real result always needs an explicit winner.
  const built = buildMatchRequest(serverId, order, picks, winner ?? (isMock ? 1 : null));
  const sending = attempt?.status === 'sending';
  const locked = attempt !== null || preview !== null;
  const name = (id: Id) => byId.get(id)?.name ?? `User ${id}`;
  const showRoster = !isMock || choosing;

  async function send(current: MatchAttempt) {
    if (phase.current === 'sending' || phase.current === 'committed') return;
    phase.current = 'sending';
    // The request keeps the scope it started in; a late answer never edits a newer identity or mode.
    const requestScope = scope;
    const previouslyUnconfirmed = current.status === 'unresolved';
    const running: MatchAttempt = { ...current, status: 'sending', message: '' };
    saveAttempt(running);
    setAttempt(running);
    setFailure('');
    try {
      const response = await postMatch(requestScope, current.body, current.key);
      clearAttempt(current);
      phase.current = 'committed';
      invalidateAfterMatch(client, requestScope, serverId);
      if (!alive.current) return;
      setAttempt(null);
      setCommitted({ response, winner: winningTeam(response.data) });
      setAssignment({});
      setWinner(null);
    } catch (error) {
      // A rejection of this retry cannot prove that an earlier, unconfirmed request did not commit.
      if (isDefinitiveFailure(error) && !previouslyUnconfirmed) {
        phase.current = 'idle';
        clearAttempt(current);
        if (!alive.current) return;
        setAttempt(null);
        setFailure(errorMessage(error));
        return;
      }
      phase.current = 'unresolved';
      const unresolved: MatchAttempt = { ...current, status: 'unresolved', message: errorMessage(error) };
      saveAttempt(unresolved);
      if (alive.current) setAttempt(unresolved);
    }
  }

  /** The only place an attempt, and so a request, begins. Nothing earlier is retained or sent. */
  function launch(body: MatchRequest) {
    if (phase.current !== 'preview') return;
    setPreview(null);
    void send(startAttempt(scope.userId, scope.mode, body));
  }
  useEffect(() => { launchRef.current = launch; });

  // Cosmetic steps only; unmounting or cancelling clears the timer and nothing is sent.
  useEffect(() => {
    if (!preview || phase.current !== 'preview') return;
    if (!animationsEnabled) {
      launchRef.current(preview.body);
      return;
    }
    const timer = setTimeout(() => {
      if (preview.step >= TOTAL_STEPS) launchRef.current(preview.body);
      else setPreview({
        ...preview,
        step: preview.step + 1,
        order: preview.step >= ORDER_STEPS ? shuffled(preview.order, Math.random) : preview.order,
      });
    }, STEP_MS);
    return () => clearTimeout(timer);
  }, [preview, animationsEnabled]);

  function start() {
    if (!built.ok || locked || phase.current !== 'idle') return;
    phase.current = 'preview';
    // Only the local demo draws; a real result is exactly what the operator picked.
    const body: MatchRequest = isMock && winner === null ? { ...built.body, winner: drawWinner(Math.random) } : built.body;
    if (!isMock || !animationsEnabled) launch(body);
    else setPreview({ body, order: shuffled(body.teams.flat(), Math.random), step: 0 });
  }

  function discard() {
    phase.current = 'idle';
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

  function cancelPreview() {
    if (phase.current !== 'preview') return;
    phase.current = 'idle';
    setPreview(null);
  }

  function changeOpen(next: boolean) {
    // A request already sent cannot be cancelled by closing its presentation.
    if (!next) cancelPreview();
    setOpen(next);
  }

  function anotherMatch() {
    phase.current = 'idle';
    setCommitted(null);
  }

  const frozen = attempt?.body ?? preview?.body ?? null;
  const lineup: readonly (readonly Id[])[] = frozen?.teams ?? [order.filter(id => picks[id] === 1), order.filter(id => picks[id] === 2)];
  const candidate = preview ? rouletteCandidate(preview.body.winner, preview.step) : null;
  const landed = preview !== null && preview.step >= TOTAL_STEPS;
  const teamState = (team: Team): 'lit' | 'landed' | 'pending' | undefined =>
    preview ? (candidate === team ? (landed ? 'landed' : 'lit') : undefined) : frozen?.winner === team ? 'pending' : undefined;

  const description = isMock
    ? '5v5 · Ranked match'
    : `Report a finished five-against-five result for ${serverName}.`;

  return <>
    <button type="button" className={`${ui.button} w-full`} onClick={() => { if (!attempt) anotherMatch(); setOpen(true); }} disabled={disabled}>
      <PlayIcon />Play match
    </button>
    <Modal open={open} onOpenChange={changeOpen} title="Play match" description={description}>
      {committed ? <div className={panel}>
        <p className={`m-0 flex items-center gap-2 text-[15px] font-semibold [&_svg]:size-[18px] ${colors.success}`} role="status">
          <CheckCircledIcon />{committed.winner ? `Team ${committed.winner} won · Match committed` : 'Match committed'}
        </p>
        <div className={stage}>
          {TEAMS.map(team => <section key={team} className={teamBox(committed.winner === team)} data-team={team} data-state={committed.winner === team ? 'landed' : undefined} aria-label={`Team ${team} result`}>
            <header className="mb-2 flex items-center gap-2"><h3 className={teamHeading}>Team {team}</h3>{committed.winner === team && <span className={badge}>Winner</span>}</header>
            <ul className="m-0 grid list-none gap-0.5 p-0">
              {committed.response.data.players.filter(row => row.team === team).map(row => <motion.li key={row.user_id} className={slot} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                <Avatar name={name(row.user_id)} id={row.user_id} size="2xs" />
                <span className={slotName}>{name(row.user_id)}</span>
                <span className={`${mono} ml-auto text-xs ${row.mmr_after > row.mmr_before ? colors.success : colors.muted}`} data-gain={row.mmr_after > row.mmr_before}>{row.mmr_before} → {row.mmr_after} ({signed(row.mmr_after - row.mmr_before)})</span>
              </motion.li>)}
            </ul>
          </section>)}
        </div>
        <div className={`flex flex-wrap justify-between gap-2 text-xs ${colors.muted}`}><span className={mono}>Match {committed.response.data.id}</span><TimingBadge response={committed.response} /></div>
        <div className={actions}>
          <button type="button" className={ui.secondaryButton} onClick={anotherMatch}>Play another match</button>
          <button type="button" className={ui.button} onClick={() => setOpen(false)}>Done</button>
        </div>
      </div>
      : !locked && players.length < MINIMUM_PLAYERS ? <div className={`px-2 py-6 text-center text-[13px] ${colors.muted}`}>
        <h3 className={colors.ink}>Not enough ranked members</h3>
        <p>{serverName} lists {players.length} ranked {players.length === 1 ? 'member' : 'members'}. A match needs ten distinct members.</p>
      </div>
      : <form className={panel} onSubmit={event => { event.preventDefault(); start(); }}>
        {failure && <p className={errorBox} role="alert">The server rejected this match and nothing was committed. {failure}</p>}
        <div className={stage}>
          {TEAMS.map(team => <TeamColumn key={team} team={team} ids={lineup[team - 1]} name={name} state={teamState(team)} badge={teamState(team) === 'pending' ? 'Pending win' : teamState(team) === 'landed' ? 'Draw landed' : undefined} />)}
        </div>

        {preview && <div className={`grid gap-2.5 rounded-md border border-dashed p-3 ${colors.border}`}>
          <div className="flex items-center justify-between gap-2">
            <p className={`m-0 text-[13px] font-semibold ${colors.ink}`} role="status">{preview.step < ORDER_STEPS ? 'Calling players' : landed ? `Draw landed on Team ${preview.body.winner}` : 'Drawing the winning team'}</p>
            <span className={badge}>Preview · not recorded</span>
          </div>
          <ol className="m-0 grid min-h-[46px] list-none grid-cols-10 gap-1 p-0 max-[480px]:min-h-24 max-[480px]:grid-cols-5" aria-label="Play order preview">
            {preview.order.slice(0, Math.min(preview.step, ORDER_STEPS)).map((id, index) => <motion.li layout="position" key={id} title={name(id)} className="grid justify-items-center text-[11px] tabular-nums first:font-bold first:text-[#a4adff] light:first:text-[#4752c4] night:first:text-[#abb4ff] onyx:first:text-[#a9b1ff]" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <Avatar name={name(id)} id={id} size="xs" /><span>#{index + 1}</span><span className="sr-only">{name(id)}</span>
            </motion.li>)}
          </ol>
          <div className="grid grid-cols-2 gap-2" aria-hidden="true">
            {TEAMS.map(team => <span key={team} className={roulette(candidate === team, landed && candidate === team)} data-lit={candidate === team} data-landed={landed && candidate === team}>Team {team}</span>)}
          </div>
          <div className={`h-1 overflow-hidden rounded-[2px] ${inkTint10}`} role="progressbar" aria-label="Preview progress" aria-valuemin={0} aria-valuemax={TOTAL_STEPS} aria-valuenow={preview.step}>
            <motion.i className="block h-full origin-left bg-[#5865f2]" animate={{ scaleX: preview.step / TOTAL_STEPS }} initial={false} />
          </div>
          <div className={actions}>
            <button type="button" className={`${ui.quietButton} ${ui.compact}`} onClick={cancelPreview}>Cancel</button>
            <button type="button" className={`${ui.secondaryButton} ${ui.compact}`} onClick={() => launch(preview.body)}>Skip preview</button>
          </div>
        </div>}

        {sending && <div className={`grid gap-1.5 rounded-md p-3 text-[13px] ${colors.warningSoft} ${colors.warning}`} role="status">
          <strong>Waiting for the server…</strong>
          <span className={colors.text}>Nothing is committed and no rank has changed until it answers.</span>
          <i className="h-1 rounded-[2px] bg-[repeating-linear-gradient(90deg,#e8bc70_0_6px,transparent_6px_12px)] opacity-60 light:bg-[repeating-linear-gradient(90deg,#845b12_0_6px,transparent_6px_12px)]" aria-hidden="true" />
        </div>}
        {attempt?.status === 'unresolved' && <div className={errorBox} role="alert">
          <strong>The server did not confirm this match</strong>
          <p className={errorText}>{attempt.message} It may have been committed. Retrying sends the same teams, winner and Idempotency-Key, so it cannot count twice.</p>
          <p className={`${errorText} ${mono} text-[11px] [overflow-wrap:anywhere]`}>{attempt.key}</p>
          <div className={actions}>
            <button type="button" className={ui.secondaryButton} onClick={discard}>Discard attempt</button>
            <button type="button" className={ui.button} onClick={() => void send(attempt)}><ReloadIcon />Retry same match</button>
          </div>
          <p className={`${errorText} text-xs`}>Discarding forgets this key. If the match did commit, a new attempt records a second match.</p>
        </div>}

        {!locked && <>
          {isMock && <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={ui.secondaryButton} onClick={() => setAssignment(drawLineup(order, Math.random))}><ShuffleIcon />Shuffle teams</button>
            <button type="button" className={ui.quietButton} aria-expanded={choosing} onClick={() => setChoosing(value => !value)}>Choose players</button>
          </div>}
          {showRoster && <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className={`mb-1.5 ${legend}`}>Players</legend>
            <div className="mb-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-2 text-xs">
              <span className={`${mono} mr-auto ${colors.muted}`} aria-live="polite">Team 1 {counts[1]}/{TEAM_SIZE} · Team 2 {counts[2]}/{TEAM_SIZE}</span>
              <button type="button" className={`${ui.secondaryButton} ${ui.compact}`} onClick={() => setAssignment(topTenTeams(order))}>Fill from top ten</button>
              <button type="button" className={`${ui.quietButton} ${ui.compact}`} onClick={() => { setAssignment({}); setWinner(null); }}>Clear</button>
            </div>
            <ul className="m-0 max-h-[260px] list-none overflow-y-auto p-0">
              {players.map(player => {
                const team = picks[player.id];
                return <li key={player.id} className="grid grid-cols-[28px_minmax(0,1fr)_auto_112px] items-center gap-2.5 py-[3px] text-sm max-[560px]:grid-cols-[28px_minmax(0,1fr)_104px]">
                  <Avatar name={player.name} id={player.id} size="xs" />
                  <span className={`min-w-0 truncate ${colors.ink}`}>{player.name}</span>
                  <span className={`${mono} text-xs max-[560px]:hidden ${colors.muted}`}>#{player.rank} · {player.mmr}</span>
                  <select className={`min-h-[30px] w-full rounded-md border px-1.5 py-0.5 text-[13px] ${colors.composer} ${colors.ink} ${colors.border}`} aria-label={`Team for ${player.name}`} value={team ?? ''} onChange={event => assign(player.id, event.target.value === '' ? '' : Number(event.target.value) as Team)}>
                    <option value="">Not playing</option>
                    {TEAMS.map(option => <option key={option} value={option} disabled={team !== option && counts[option] >= TEAM_SIZE}>Team {option}</option>)}
                  </select>
                </li>;
              })}
            </ul>
            {players.length >= 100 && <p className={note}>Showing the top 100 ranked members.</p>}
          </fieldset>}
          <fieldset className="m-0 flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1 border-0 p-0">
            <legend className={`float-left mr-1 leading-8 ${legend}`}>Winner</legend>
            {isMock && <label className={`inline-flex min-h-8 items-center gap-1.5 text-sm ${colors.text}`}><input type="radio" name={`${ids}-winner`} checked={winner === null} onChange={() => setWinner(null)} /> Random</label>}
            {TEAMS.map(team => <label key={team} className={`inline-flex min-h-8 items-center gap-1.5 text-sm ${colors.text}`}>
              <input type="radio" name={`${ids}-winner`} checked={winner === team} onChange={() => setWinner(team)} /> Team {team}
            </label>)}
          </fieldset>
          {!built.ok && <p className={note} id={`${ids}-problems`}>{isMock && !choosing ? 'Shuffle teams, or choose ten players, to start.' : built.problems.join(' ')}</p>}
          <div className={actions}>
            <button type="submit" className={ui.button} disabled={!built.ok} aria-describedby={`${ids}-problems`}>
              {isMock ? <><PlayIcon />Start match</> : 'Record result'}
            </button>
          </div>
        </>}
      </form>}
    </Modal>
  </>;
}
