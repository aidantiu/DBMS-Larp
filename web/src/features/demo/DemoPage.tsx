import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDownIcon, DownloadIcon, OpenInNewWindowIcon, PlayIcon, StopIcon } from '@radix-ui/react-icons';
import { ApiError, errorMessage } from '../../lib/http';
import type { RunEvent, RunRecord } from '../../lib/models';
import { parseDurationMs } from '../../lib/validation';
import { grafanaUrl } from '../../lib/grafana';
import { colors, mono, transition, ui } from '../../lib/styles';
import { AdminLayout, adminUi } from '../admin/AdminLayout';
import { activeRunIdFromBody, formatErrorRate, formatP95, formatRps } from '../admin/runs';
import { dashboardByUid, type QueryPanel } from '../monitoring/dashboards';
import { formatUnit } from '../monitoring/format';
import { placePanel, QueryPanelView } from '../monitoring/MonitoringPage';
import { queryTarget } from '../monitoring/api';
import { cancelDemoRun, getDemoConfig, getDemoRun, getDemoSwitch, startDemoRun, streamDemoRun } from './api';
import { DEMO_PRESETS, GATE, HOST_A_SPEC, warmUpRequest, type DemoMode, type SwitchState } from './presets';
import { currentRung, readRung, rungWindows, type RungReading } from './rungs';

const RANGE_SECONDS = 900;
const STEP_SECONDS = 5;
const REFRESH_MS = 5000;
const STORAGE_KEY = 'dbms-demo-run';
// Grafana's dashboard panels (uid dbms-host-a), in PR71's reading order.
const GRAFANA_PANELS = [3, 5, 4, 14, 22];

const button = 'h-9! min-h-9! [&_svg]:size-4! not-disabled:active:translate-y-px motion-reduce:active:translate-y-0 no-motion:active:translate-y-0';
const link = `inline-flex items-center gap-2 rounded-lg text-xs leading-4 no-underline hover:underline active:opacity-80 [&_svg]:size-4 [&_svg]:shrink-0 ${colors.accentText} ${transition}`;
const alert = `m-0 max-w-[75ch] rounded-lg p-3 text-sm leading-5 [overflow-wrap:anywhere] ${colors.dangerSoft} ${colors.danger}`;
const noticeStyle = `m-0 max-w-[75ch] rounded-lg p-3 text-sm leading-5 ${colors.composer} ${colors.text}`;
const contextToggle = `flex w-fit cursor-pointer list-none items-center gap-2 rounded-lg p-2 text-xs leading-4 hover:underline active:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-current [&::-webkit-details-marker]:hidden [&_svg]:size-4 [&_svg]:shrink-0 ${colors.muted} ${colors.hoverSurface} ${transition}`;
const factsStyle = `m-0 flex min-w-0 flex-wrap gap-x-6 gap-y-2 [&>div]:grid [&>div]:min-w-0 [&>div]:gap-1 [&_dt]:text-xs [&_dt]:leading-4 [&_dd]:m-0 [&_dd]:text-[15px] [&_dd]:leading-5 [&_dd]:font-semibold [&_dd]:tabular-nums [&_dd]:[overflow-wrap:anywhere] ${colors.ink}`;
const factLabel = colors.muted;
const pane = 'grid min-w-0 content-start gap-2';
const paneHead = 'flex min-w-0 flex-wrap items-center justify-between gap-3';
const panelBox = 'h-[270px] min-w-0';
const rawQuery = `m-0 min-w-0 overflow-auto rounded-lg border p-2 text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere] ${mono} ${colors.composer} ${colors.border} ${colors.ink}`;

interface Observed { id: string; own: boolean }

const SWITCH_POLL_MS = 1000;
const switchActive = (state: SwitchState | undefined) => state?.phase === 'restoring' || state?.phase === 'warming' || state?.phase === 'starting';

function switchText(state: SwitchState): string {
  const preset = state.mode ? DEMO_PRESETS[state.mode] : null;
  if (state.phase === 'restoring') return `Restoring snapshot ${state.snapshot} on Host A (Postgres and the API restart)…`;
  if (state.phase === 'warming') return `Warming up ${preset ? warmUpRequest(preset).rate_ladder[0] : '?'} RPS for 30 s (discarded)…`;
  return 'Starting the ladder…';
}

function storedRun(): Observed | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
    if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'string' && 'own' in value && typeof value.own === 'boolean') return { id: value.id, own: value.own };
  } catch { /* Ignore an unavailable store or a damaged entry. */ }
  return null;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return active ? now : Date.now() / 1000;
}

function clock(total: number): string {
  const whole = Math.max(0, Math.floor(total));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

function grafanaRangeLink(from: number, to: number | null): string | null {
  const base = grafanaUrl();
  if (!base) return null;
  const url = new URL('/d/dbms-host-a', base.origin);
  url.searchParams.set('from', String(Math.floor(from * 1000)));
  url.searchParams.set('to', to === null ? 'now' : String(Math.ceil(to * 1000)));
  if (to === null) url.searchParams.set('refresh', '5s');
  return url.href;
}

/** k6's summary-export numbers the page reports after a run. */
function summaryFacts(summary: unknown): { label: string; value: string }[] {
  if (!summary || typeof summary !== 'object' || !('metrics' in summary) || !summary.metrics || typeof summary.metrics !== 'object') return [];
  const metrics = summary.metrics as Record<string, Record<string, unknown> | undefined>;
  const number = (metric: string, field: string) => {
    const value = metrics[metric]?.[field];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  };
  const facts: { label: string; value: string }[] = [];
  const requests = number('http_reqs', 'count');
  const rate = number('http_reqs', 'rate');
  const p95 = number('http_req_duration', 'p(95)');
  const failed = number('http_req_failed', 'value');
  if (requests !== null) facts.push({ label: 'Requests', value: requests.toLocaleString('en-US') });
  if (rate !== null) facts.push({ label: 'Average client RPS', value: rate.toLocaleString('en-US', { maximumFractionDigits: 1 }) });
  if (p95 !== null) facts.push({ label: 'Client p95 (k6)', value: `${p95.toFixed(1)} ms` });
  if (failed !== null) facts.push({ label: 'Failed requests', value: `${(failed * 100).toFixed(2)}%` });
  return facts;
}

function statusColor(status: RunRecord['status'] | undefined): string {
  if (status === 'passed') return colors.success;
  if (status === 'failed' || status === 'error') return colors.danger;
  if (status === 'cancelled') return colors.warning;
  return colors.ink;
}

const VERDICT_LABELS = { waiting: 'Waiting', measuring: 'Measuring', pass: 'PASS', fail: 'FAIL', 'no-data': 'No data', stopped: 'Stopped', 'not-run': 'Not run' } as const;
const VERDICT_TONES: Record<RungReading['verdict'], string> = {
  waiting: colors.muted,
  measuring: `${colors.warningSoft} ${colors.warning}`,
  pass: `${colors.successSoft} ${colors.success}`,
  fail: `${colors.dangerSoft} ${colors.danger}`,
  'no-data': `${colors.warningSoft} ${colors.warning}`,
  stopped: `${colors.warningSoft} ${colors.warning}`,
  'not-run': colors.muted,
};

function RungStrip({ readings, current }: { readings: readonly RungReading[]; current: number | null }) {
  return <ol className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2 p-0" aria-label="Ladder rungs">
    {readings.map(reading => <li key={reading.index}
      className={`grid content-start gap-1 rounded-lg p-3 ${reading.index === current ? colors.selected : colors.composer}`}
      data-verdict={reading.verdict} aria-current={reading.index === current ? 'step' : undefined}>
      <span className={`text-sm leading-5 font-semibold tabular-nums ${colors.ink}`}>{reading.target.toLocaleString('en-US')} RPS</span>
      <span className={`justify-self-start ${adminUi.tag} ${VERDICT_TONES[reading.verdict]}`}>{VERDICT_LABELS[reading.verdict]}</span>
      <span className={`flex flex-wrap gap-x-3 gap-y-1 text-xs leading-4 tabular-nums ${colors.text}`}>
        <span>{reading.rps === null ? '-' : formatUnit(reading.rps, 'reqps')}</span>
        <span>p95 {reading.p95Seconds === null ? '-' : formatUnit(reading.p95Seconds, 's')}</span>
        {reading.errorRate !== null && <span>{(reading.errorRate * 100).toFixed(2)}% err</span>}
      </span>
    </li>)}
  </ol>;
}

/** Server-side series for the rung verdicts and the downloadable Prometheus snapshot. */
const VERDICT_TARGETS = [
  { key: 'rps', panel: 1, refId: 'A' },
  { key: 'p95', panel: 2, refId: 'A' },
  { key: 'errors', panel: 3, refId: 'A' },
] as const;

function downloadSnapshot(record: RunRecord, start: number, end: number, series: unknown) {
  const demo = dashboardByUid('dbms-demo')!;
  const queries = VERDICT_TARGETS.map(target => ({ ...target, expr: (demo.panels.find(panel => panel.id === target.panel) as QueryPanel).targets.find(item => item.refId === target.refId)!.expr }));
  const blob = new Blob([JSON.stringify({ run: record, range: { start, end, step: STEP_SECONDS }, queries, series }, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `prometheus-${record.id}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
}

export function DemoPage({ isMock }: { isMock: boolean }) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<DemoMode>('2');
  const [observed, setObserved] = useState<Observed | null>(storedRun);
  const [starting, setStarting] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [sample, setSample] = useState<RunEvent | null>(null);
  const [streamError, setStreamError] = useState<unknown>(null);
  const actionPending = useRef(false);

  const config = useQuery({ queryKey: ['demo', 'config'], queryFn: ({ signal }) => getDemoConfig(signal), retry: false });
  const record = useQuery({
    queryKey: ['demo', 'run', observed?.id],
    queryFn: ({ signal }) => getDemoRun(observed!.id, signal),
    enabled: observed !== null,
    refetchInterval: query => query.state.data?.status === 'running' ? REFRESH_MS : false,
    retry: false,
  });
  const dbSwitch = config.data?.db_switch === true;
  const hostSwitch = useQuery({
    queryKey: ['demo', 'switch'],
    queryFn: ({ signal }) => getDemoSwitch(signal),
    enabled: dbSwitch,
    refetchInterval: query => switching || switchActive(query.state.data) ? SWITCH_POLL_MS : false,
    retry: false,
  });
  const switchState = hostSwitch.data;
  const run = record.data;
  const running = run?.status === 'running';
  const readingRun = observed !== null && record.isPending;
  const now = useNow(running || switching);

  // One stream per running run; closing the page closes it, not the run.
  useEffect(() => {
    if (!observed || !running) return;
    const controller = new AbortController();
    setStreamError(null);
    streamDemoRun(observed.id, setSample, controller.signal)
      .then(() => queryClient.invalidateQueries({ queryKey: ['demo', 'run', observed.id] }))
      .catch((error: unknown) => { if (!controller.signal.aborted) setStreamError(error); });
    return () => controller.abort();
  }, [observed, running, queryClient]);

  const startedAt = run?.started_at ? Date.parse(run.started_at) / 1000 : null;
  const finishedAt = run?.finished_at ? Date.parse(run.finished_at) / 1000 : null;
  const holdSeconds = run ? (parseDurationMs(run.request.duration) ?? 0) / 1000 : 0;
  const windows = startedAt !== null ? rungWindows(startedAt, run!.request.rate_ladder, holdSeconds) : [];
  const verdictEnd = finishedAt ?? now;

  const verdictSeries = useQuery({
    queryKey: ['demo', 'verdicts', run?.id, finishedAt],
    enabled: startedAt !== null,
    refetchInterval: running ? REFRESH_MS : false,
    queryFn: async ({ signal }) => {
      const start = Math.floor(startedAt!);
      const end = Math.max(start + STEP_SECONDS, Math.ceil(finishedAt ?? Date.now() / 1000));
      const results = await Promise.all(VERDICT_TARGETS.map(target =>
        queryTarget({ dashboard: 'dbms-demo', panel: target.panel, refId: target.refId, values: {}, start, end, step: STEP_SECONDS }, signal)));
      const points = results.map(series => series[0]?.points ?? []);
      return { start, end, rps: points[0], p95: points[1], errors: points[2] };
    },
  });
  const readings = windows.map(window => readRung(window, verdictSeries.data ?? { rps: [], p95: [], errors: [] }, verdictEnd, finishedAt !== null));
  const rung = running ? currentRung(windows, now) : null;
  const gateRung = readings.find(reading => reading.target === GATE.rps);

  function observe(next: Observed, nextNotice: string | null = null) {
    // A restarted runner can reuse an ID; neither its record nor its old verdicts may survive.
    queryClient.removeQueries({ queryKey: ['demo', 'run', next.id] });
    queryClient.removeQueries({ queryKey: ['demo', 'verdicts', next.id] });
    // Persist before rendering, including when the start response arrives after navigating away.
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      nextNotice = `${nextNotice ? `${nextNotice} ` : ''}This tab cannot save run recovery. Keep the run ID before leaving.`;
    }
    setNotice(nextNotice);
    setObserved(next);
  }

  // Follow a switch this page started, or one already under way when the page (re)loaded.
  useEffect(() => {
    if (!switchState) return;
    if (switchActive(switchState)) { setSwitching(true); return; }
    if (!switching) return;
    setSwitching(false);
    if (switchState.phase === 'started' && switchState.run_id) observe({ id: switchState.run_id, own: true });
    else if (switchState.phase === 'failed') setActionError(new Error(switchState.error ?? 'The Host A switch failed.'));
    // observe only touches the query cache, storage and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [switchState, switching]);

  async function start() {
    if (actionPending.current || running || readingRun || switching || config.data?.runner_configured !== true) return;
    actionPending.current = true;
    setStarting(true);
    setActionError(null);
    setNotice(null);
    setSample(null);
    setStreamError(null);
    try {
      const started = await startDemoRun(mode);
      if ('phase' in started) {
        queryClient.setQueryData(['demo', 'switch'], started);
        setSwitching(true);
      } else {
        observe({ id: started.id, own: true });
      }
    } catch (error) {
      const active = error instanceof ApiError && error.status === 409 ? activeRunIdFromBody(error.body) : null;
      if (active) {
        observe({ id: active, own: false }, 'Another run is active. This page observes it but cannot stop it.');
      } else {
        setActionError(error);
      }
    } finally {
      actionPending.current = false;
      setStarting(false);
    }
  }

  async function stop() {
    if (!observed?.own || !running || actionPending.current) return;
    actionPending.current = true;
    setStopping(true);
    setActionError(null);
    try {
      await cancelDemoRun(observed.id);
      await queryClient.invalidateQueries({ queryKey: ['demo', 'run', observed.id] });
    } catch (error) {
      setActionError(error);
    } finally {
      actionPending.current = false;
      setStopping(false);
    }
  }

  const configured = config.data?.runner_configured === true;
  const busy = starting || running || readingRun || switching;
  const grafana = dashboardByUid('dbms-host-a')!;
  const demo = dashboardByUid('dbms-demo')!;
  const grafanaLink = startedAt !== null ? grafanaRangeLink(startedAt - 60, running ? null : (finishedAt ?? null)) : grafanaRangeLink(now - RANGE_SECONDS, null);
  const facts = summaryFacts(run?.summary);

  const controls = <div className="flex min-w-0 max-w-full flex-wrap items-end gap-4">
    <fieldset className="group m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0 disabled:opacity-45" disabled={busy}>
      <legend className={`mb-1 text-xs leading-4 font-medium ${colors.muted}`}>Database</legend>
      {(['1', '2'] as const).map(value => <label key={value}
        className={`flex min-w-0 flex-1 basis-[220px] cursor-pointer items-start gap-2 rounded-lg border p-2 group-disabled:cursor-not-allowed ${colors.border} ${mode === value ? colors.selected : colors.canvas} ${colors.hoverSurface} ${transition}`}>
        <input type="radio" name="demo-mode" value={value} checked={mode === value} onChange={() => setMode(value)} className={`mt-1 size-4 shrink-0 cursor-pointer accent-current disabled:cursor-not-allowed ${colors.accentText}`} />
        <span className="grid min-w-0 gap-1">
          <b className={`text-[13px] leading-4 font-semibold ${colors.ink}`}>{DEMO_PRESETS[value].label}</b>
          <small className={`flex flex-wrap gap-x-3 gap-y-1 text-xs leading-4 tabular-nums ${colors.muted}`}>
            <span>{DEMO_PRESETS[value].request.rate_ladder.join(', ')} RPS</span>
            <span>{DEMO_PRESETS[value].request.duration} per rung</span>
          </small>
        </span>
      </label>)}
    </fieldset>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={`${ui.button} ${button}`} disabled={!configured || busy} onClick={() => void start()}>
        <PlayIcon aria-hidden="true" />{switching ? 'Switching…' : starting ? 'Starting…' : 'Start load test'}
      </button>
      {running && observed?.own && <button type="button" className={`${ui.dangerButton} ${colors.hover} ${button}`} disabled={stopping} onClick={() => void stop()}>
        <StopIcon aria-hidden="true" />{stopping ? 'Stopping…' : 'Stop'}
      </button>}
    </div>
  </div>;

  return <AdminLayout title="Live load test" synthetic={isMock} actions={controls}>
    <div className="grid min-w-0 gap-4">
      <details>
        <summary className={contextToggle}><ChevronDownIcon aria-hidden="true" />Run context</summary>
        <div className={`grid max-w-[75ch] gap-2 px-2 pt-2 text-xs leading-5 ${colors.muted}`}>
          {dbSwitch
            ? <p className="m-0">Each start first restores Host A to the matching database: Before uses snapshot <code>{DEMO_PRESETS['1'].snapshot}</code> (A0, bloated), After uses <code>{DEMO_PRESETS['2'].snapshot}</code> (A11). A 30 s warm-up runs and is discarded, then the ladder starts.</p>
            : <p className="m-0">The Host A switch is off (<code>DEMO_DB_SWITCH=off</code>): mode sets <code>X-DB-Mode</code> only and does not change Host A's schema.</p>}
          <p className="m-0">k6 sends traffic from this laptop to Host A. The UI is outside the measured path.</p>
          <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0">{HOST_A_SPEC.split(' · ').map(part => <li key={part}>{part}</li>)}</ul>
        </div>
      </details>
      {switching && switchState && switchActive(switchState) && <div className={noticeStyle} role="status">
        <b>{switchText(switchState)}</b> <span className="tabular-nums">{switchState.since && clock(now - Date.parse(switchState.since) / 1000)}</span>
        {switchState.phase === 'restoring' && switchState.detail && <div className="mt-1"><code className={mono}>{switchState.detail}</code></div>}
      </div>}
      {config.error != null && <p className={alert} role="alert">{errorMessage(config.error)}</p>}
      {config.data && !configured && <p className={alert} role="alert">Load-test control is not configured. Set K6_RUNNER_HMAC_KEY (and RUNNER_URL if the runner is not on localhost:7070) in loadtest/.env or web/.env.local, then restart the dev server.</p>}
      {actionError != null && <p className={alert} role="alert">{errorMessage(actionError)}</p>}
      {notice && <p className={noticeStyle} role="status">{notice}</p>}

      {observed && <section className={`grid gap-3 ${adminUi.well} ${adminUi.wellPad}`} aria-label="Run facts">
        <dl className={factsStyle}>
          <div><dt className={factLabel}>Run</dt><dd><code className="text-xs">{observed.id}</code></dd></div>
          <div><dt className={factLabel}>Status</dt><dd data-status={run?.status} className={record.error ? colors.danger : statusColor(run?.status)}>
            {record.error ? <span role="alert">{errorMessage(record.error)}</span> : run?.status ?? 'Loading…'}
          </dd></div>
          {run && <>
            <div><dt className={factLabel}>Preset</dt><dd className="flex flex-wrap gap-x-3"><span>{run.request.preset}</span><span>{run.request.mode_or_step}</span></dd></div>
            <div><dt className={factLabel}>Ladder</dt><dd>{run.request.rate_ladder.join(', ')} RPS × {run.request.duration}</dd></div>
            <div><dt className={factLabel}>Rung</dt><dd>{rung !== null ? `${rung + 1}/${windows.length} (${windows[rung].target} RPS)` : running ? 'Starting' : '-'}</dd></div>
            <div><dt className={factLabel}>Elapsed</dt><dd>{startedAt !== null ? clock((finishedAt ?? now) - startedAt) : '-'}</dd></div>
          </>}
          <div><dt className={factLabel}>k6 RPS</dt><dd>{sample ? formatRps(sample) : '-'}</dd></div>
          <div><dt className={factLabel}>k6 p95 (client)</dt><dd>{sample ? formatP95(sample) : '-'}</dd></div>
          <div><dt className={factLabel}>k6 errors</dt><dd>{sample ? formatErrorRate(sample) : '-'}</dd></div>
        </dl>
        {streamError != null && <p className={alert} role="alert">Metric stream interrupted: {errorMessage(streamError)}</p>}
        {readings.length > 0 && <RungStrip readings={readings} current={rung} />}
        {gateRung && (gateRung.verdict === 'measuring' || gateRung.verdict === 'pass' || gateRung.verdict === 'fail' || gateRung.verdict === 'no-data') && <p className={`m-0 text-sm leading-5 ${colors.text}`} data-verdict={gateRung.verdict}>
          ADR-0030 gate (server p95 &lt; 200 ms at 1,000 RPS, errors &lt; 1%; p99 &lt; 400 ms in the gate report): <b className={gateRung.verdict === 'pass' ? colors.success : gateRung.verdict === 'measuring' ? colors.text : colors.danger}>{{ measuring: 'measuring', pass: 'PASS', fail: 'FAIL', 'no-data': 'NO DATA' }[gateRung.verdict]}</b>
        </p>}
        {verdictSeries.error != null && <p className={alert} role="alert">Rung verdicts need Prometheus: {errorMessage(verdictSeries.error)}</p>}
        {run && run.status !== 'running' && <div className={`grid gap-2 border-t pt-3 ${colors.border}`}>
          <h2 className={adminUi.sectionTitle}>Evidence</h2>
          {facts.length > 0 && <dl className={factsStyle}>{facts.map(fact => <div key={fact.label}><dt className={factLabel}>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>}
          <ul className={`m-0 grid list-none justify-items-start gap-2 p-0 text-sm leading-5 ${colors.text}`}>
            <li className="min-w-0 max-w-full [overflow-wrap:anywhere]">Runner record: <code className="text-xs">results/{run.request.mode_or_step}/{run.id}.json</code>{run.status === 'cancelled' && <span className={colors.warning}> (cancelled: not valid evidence)</span>}</li>
            {verdictSeries.data && <li><button type="button" className={`${ui.secondaryButton} ${button}`} onClick={() => downloadSnapshot(run, verdictSeries.data.start, verdictSeries.data.end, { rps: verdictSeries.data.rps, p95: verdictSeries.data.p95, errors: verdictSeries.data.errors })}>
              <DownloadIcon aria-hidden="true" />Prometheus snapshot (JSON)
            </button></li>}
            {grafanaLink && <li><a href={grafanaLink} target="_blank" rel="noopener noreferrer" className={link}>This run in Grafana<OpenInNewWindowIcon aria-hidden="true" /></a></li>}
          </ul>
          <p className={`m-0 max-w-[75ch] text-xs leading-5 ${colors.muted}`}>Live verdicts are not gate evidence. Use the stored run from <code>loadtest/run-step.sh</code> (#24).</p>
        </div>}
      </section>}

      <div className="grid min-w-0 grid-cols-2 items-start gap-4 @max-[900px]/admin-body:grid-cols-[minmax(0,1fr)]">
        <section className={pane} aria-label="Grafana dashboard panels">
          <header className={paneHead}>
            <h2 className={adminUi.sectionTitle}>Grafana · {grafana.title}</h2>
            {grafanaLink && <a href={grafanaLink} target="_blank" rel="noopener noreferrer" className={link}>Open in Grafana<OpenInNewWindowIcon aria-hidden="true" /></a>}
          </header>
          {GRAFANA_PANELS.map(id => {
            const panel = grafana.panels.find(item => item.id === id) as QueryPanel;
            return <div key={id} className={panelBox}>
              <QueryPanelView dashboard={grafana} placed={placePanel(panel)} panel={panel} rangeSeconds={RANGE_SECONDS} refreshMs={REFRESH_MS} live={false} stepSeconds={STEP_SECONDS} />
            </div>;
          })}
        </section>
        <section className={pane} aria-label="Raw Prometheus queries">
          <header className={paneHead}><h2 className={adminUi.sectionTitle}>Prometheus · raw queries</h2></header>
          {demo.panels.map(item => {
            const panel = item as QueryPanel;
            return <div key={panel.id} className="grid min-w-0 gap-1">
              <div className={panelBox}>
                <QueryPanelView dashboard={demo} placed={placePanel(panel)} panel={panel} rangeSeconds={RANGE_SECONDS} refreshMs={REFRESH_MS} live={false} stepSeconds={STEP_SECONDS} />
              </div>
              {panel.targets.filter(target => !/^[\d.]+$/.test(target.expr)).map(target => <pre key={target.refId} className={rawQuery} tabIndex={0}>{target.expr}</pre>)}
            </div>;
          })}
        </section>
      </div>
    </div>
  </AdminLayout>;
}
