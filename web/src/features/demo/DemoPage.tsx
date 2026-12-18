import { useEffect, useState, type CSSProperties } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeftIcon, DownloadIcon, PlayIcon, StopIcon } from '@radix-ui/react-icons';
import { ApiError, errorMessage } from '../../lib/http';
import type { RunEvent, RunRecord } from '../../lib/models';
import { parseDurationMs } from '../../lib/validation';
import { grafanaUrl } from '../admin/AdminPanel';
import { activeRunIdFromBody, formatErrorRate, formatP95, formatRps } from '../admin/runs';
import { dashboardByUid, type QueryPanel } from '../monitoring/dashboards';
import { formatUnit } from '../monitoring/format';
import { placePanel, QueryPanelView } from '../monitoring/MonitoringPage';
import { queryTarget } from '../monitoring/api';
import { cancelDemoRun, getDemoConfig, getDemoRun, getDemoSwitch, startDemoRun, streamDemoRun } from './api';
import { DEMO_PRESETS, GATE, HOST_A_SPEC, warmUpRequest, type DemoMode, type SwitchState } from './presets';
import { currentRung, readRung, rungWindows, type RungReading } from './rungs';
import '../monitoring/monitoring.css';
import './demo.css';

const RANGE_SECONDS = 900; // now-15m, as #58 asks
const STEP_SECONDS = 5;
const REFRESH_MS = 5000;
const STORAGE_KEY = 'dbms-demo-run';
const PANEL_HEIGHT = 270; // px; room for a three-series legend
// Grafana's dashboard panels (uid dbms-host-a) shown on the left, in reading order.
const GRAFANA_PANELS = [3, 5, 4, 14, 22];

interface Observed { id: string; own: boolean }

function storedRun(): Observed | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
    if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'string' && 'own' in value && typeof value.own === 'boolean') return { id: value.id, own: value.own };
  } catch { /* ignore a damaged entry */ }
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

const seconds = (iso: string | null | undefined) => iso ? Date.parse(iso) / 1000 : null;

const SWITCH_POLL_MS = 1000;
const switchActive = (state: SwitchState | undefined) => state?.phase === 'restoring' || state?.phase === 'warming' || state?.phase === 'starting';

function switchText(state: SwitchState): string {
  const preset = state.mode ? DEMO_PRESETS[state.mode] : null;
  if (state.phase === 'restoring') return `Restoring snapshot ${state.snapshot} on Host A (Postgres and the API restart)…`;
  if (state.phase === 'warming') return `Warming up ${preset ? warmUpRequest(preset).rate_ladder[0] : '?'} RPS for 30 s (discarded)…`;
  return 'Starting the ladder…';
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

function RungStrip({ readings, current }: { readings: readonly RungReading[]; current: number | null }) {
  return <ol className="demo-rungs" aria-label="Ladder rungs">
    {readings.map(reading => <li key={reading.index} className="demo-rung" data-verdict={reading.verdict} aria-current={reading.index === current ? 'step' : undefined}>
      <span className="demo-rung-target">{reading.target.toLocaleString('en-US')} RPS</span>
      <span className="demo-rung-badge">{{ waiting: 'Waiting', measuring: 'Measuring', pass: 'PASS', fail: 'FAIL', 'no-data': 'No data', stopped: 'Stopped', 'not-run': 'Not run' }[reading.verdict]}</span>
      <span className="demo-rung-values">
        {reading.rps === null ? '—' : formatUnit(reading.rps, 'reqps')} · p95 {reading.p95Seconds === null ? '—' : formatUnit(reading.p95Seconds, 's')}
        {reading.errorRate !== null && ` · ${(reading.errorRate * 100).toFixed(2)}% err`}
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
  const now = useNow(running || switching);

  // Follow a switch this page started, or one already under way when the page (re)loaded.
  useEffect(() => {
    if (!switchState) return;
    if (switchActive(switchState)) { setSwitching(true); return; }
    if (!switching) return;
    setSwitching(false);
    if (switchState.phase === 'started' && switchState.run_id) {
      queryClient.removeQueries({ queryKey: ['demo', 'run', switchState.run_id] });
      setObserved({ id: switchState.run_id, own: true });
    } else if (switchState.phase === 'failed') {
      setActionError(new Error(switchState.error ?? 'The Host A switch failed.'));
    }
  }, [switchState, switching, queryClient]);

  useEffect(() => {
    if (observed) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(observed));
    else sessionStorage.removeItem(STORAGE_KEY);
  }, [observed]);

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

  const startedAt = seconds(run?.started_at);
  const finishedAt = seconds(run?.finished_at);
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

  async function start() {
    setStarting(true);
    setActionError(null);
    setNotice(null);
    setSample(null);
    try {
      const started = await startDemoRun(mode);
      if ('phase' in started) {
        queryClient.setQueryData(['demo', 'switch'], started);
        setSwitching(true);
        return;
      }
      // A restarted runner forgets old IDs; never show a cached record or error for a new run.
      queryClient.removeQueries({ queryKey: ['demo', 'run', started.id] });
      setObserved({ id: started.id, own: true });
    } catch (error) {
      const active = error instanceof ApiError && error.status === 409 ? activeRunIdFromBody(error.body) : null;
      if (active) {
        queryClient.removeQueries({ queryKey: ['demo', 'run', active] });
        setObserved({ id: active, own: false });
        setNotice('Another run is already active on the runner (for example the overnight ablation). This page shows it but will not stop it.');
      } else {
        setActionError(error);
      }
    } finally {
      setStarting(false);
    }
  }

  async function stop() {
    if (!observed) return;
    setStopping(true);
    setActionError(null);
    try {
      await cancelDemoRun(observed.id);
      await queryClient.invalidateQueries({ queryKey: ['demo', 'run', observed.id] });
    } catch (error) {
      setActionError(error);
    } finally {
      setStopping(false);
    }
  }

  const configured = config.data?.runner_configured === true;
  const busy = starting || running || switching;
  const grafana = dashboardByUid('dbms-host-a')!;
  const demo = dashboardByUid('dbms-demo')!;
  const grafanaLink = startedAt !== null ? grafanaRangeLink(startedAt - 60, running ? null : (finishedAt ?? null)) : grafanaRangeLink(now - RANGE_SECONDS, null);
  const facts = summaryFacts(run?.summary);

  return <main className="monitor-page demo-page">
    <header className="monitor-header">
      <div className="monitor-title">
        <Link to="/admin/metrics" className="monitor-back"><ArrowLeftIcon />Monitoring dashboards</Link>
        <h1>Live load test</h1>
        <p className="muted">k6 on this laptop sends traffic straight to Host A ({HOST_A_SPEC}). This page only starts and watches the run; it is never in the measured path.</p>
      </div>
      <div className="demo-controls">
        <fieldset className="demo-modes" disabled={busy}>
          <legend>Database</legend>
          {(['1', '2'] as const).map(value => <label key={value}>
            <input type="radio" name="demo-mode" value={value} checked={mode === value} onChange={() => setMode(value)} />
            <span><b>{DEMO_PRESETS[value].label}</b><small>{DEMO_PRESETS[value].request.rate_ladder.join(', ')} RPS · {DEMO_PRESETS[value].request.duration} per rung</small></span>
          </label>)}
        </fieldset>
        <div className="demo-buttons">
          <button type="button" className="button" disabled={!configured || busy} onClick={() => void start()}><PlayIcon />{switching ? 'Switching…' : starting ? 'Starting…' : 'Start load test'}</button>
          {running && observed?.own && <button type="button" className="button danger" disabled={stopping} onClick={() => void stop()}><StopIcon />{stopping ? 'Stopping…' : 'Stop'}</button>}
        </div>
      </div>
    </header>

    {isMock && <p className="monitor-banner" role="note"><strong>SYNTHETIC — not benchmark evidence.</strong> Mock mode runs a compressed fake ladder and generated series; no k6, runner or Prometheus is involved.</p>}
    {dbSwitch
      ? <p className="muted demo-caveat">Each start first restores Host A to the matching database: Before uses snapshot <code>{DEMO_PRESETS['1'].snapshot}</code> (A0, bloated), After uses <code>{DEMO_PRESETS['2'].snapshot}</code> (A11). Then a 30 s warm-up runs and is discarded, and the ladder starts.</p>
      : <p className="muted demo-caveat">The Host A switch is off (DEMO_DB_SWITCH=off): the mode sets the X-DB-Mode header only, and whatever schema state Host A holds is what gets measured.</p>}
    {switching && switchState && switchActive(switchState) && <div className="demo-notice" role="status">
      <b>{switchText(switchState)}</b> {switchState.since && clock(now - seconds(switchState.since)!)}
      {switchState.phase === 'restoring' && switchState.detail && <div><code>{switchState.detail}</code></div>}
    </div>}
    {config.error != null && <p className="demo-alert" role="alert">{errorMessage(config.error)}</p>}
    {config.data && !configured && <p className="demo-alert" role="alert">Load-test control is not configured. Set K6_RUNNER_HMAC_KEY (and RUNNER_URL if the runner is not on localhost:7070) in loadtest/.env or web/.env.local, then restart the dev server.</p>}
    {actionError != null && <p className="demo-alert" role="alert">{errorMessage(actionError)}</p>}
    {notice && <p className="demo-notice" role="status">{notice}</p>}

    {observed && <section className="demo-run" aria-label="Run facts">
      <dl className="demo-facts">
        <div><dt>Run</dt><dd><code>{observed.id}</code></dd></div>
        <div><dt>Status</dt><dd data-status={run?.status}>{record.error ? errorMessage(record.error) : run?.status ?? 'Loading…'}</dd></div>
        {run && <>
          <div><dt>Preset</dt><dd>{run.request.preset} · {run.request.mode_or_step}</dd></div>
          <div><dt>Ladder</dt><dd>{run.request.rate_ladder.join(', ')} RPS × {run.request.duration}</dd></div>
          <div><dt>Rung</dt><dd>{rung !== null ? `${rung + 1}/${windows.length} · ${windows[rung].target} RPS` : running ? 'Starting' : '—'}</dd></div>
          <div><dt>Elapsed</dt><dd>{startedAt !== null ? clock((finishedAt ?? now) - startedAt) : '—'}</dd></div>
        </>}
        <div><dt>k6 RPS</dt><dd>{sample ? formatRps(sample) : '—'}</dd></div>
        <div><dt>k6 p95 (client)</dt><dd>{sample ? formatP95(sample) : '—'}</dd></div>
        <div><dt>k6 errors</dt><dd>{sample ? formatErrorRate(sample) : '—'}</dd></div>
      </dl>
      {streamError != null && <p className="demo-alert" role="alert">Metric stream interrupted: {errorMessage(streamError)}</p>}
      {readings.length > 0 && <RungStrip readings={readings} current={rung} />}
      {gateRung && (gateRung.verdict === 'measuring' || gateRung.verdict === 'pass' || gateRung.verdict === 'fail' || gateRung.verdict === 'no-data') && <p className="demo-gate" data-verdict={gateRung.verdict}>
        ADR-0030 gate (server p95 &lt; 200 ms at 1,000 RPS, errors &lt; 1%; p99 &lt; 400 ms in the gate report): <b>{{ measuring: 'measuring', pass: 'PASS', fail: 'FAIL', 'no-data': 'NO DATA' }[gateRung.verdict]}</b>
      </p>}
      {verdictSeries.error != null && <p className="muted">Rung verdicts need Prometheus: {errorMessage(verdictSeries.error)}</p>}
      {run && run.status !== 'running' && <div className="demo-after">
        <h2>Evidence</h2>
        {facts.length > 0 && <dl className="demo-facts">{facts.map(fact => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>}
        <ul>
          <li>Runner record: <code>results/{run.request.mode_or_step}/{run.id}.json</code>{run.status === 'cancelled' && ' (cancelled: not valid evidence)'}</li>
          {verdictSeries.data && <li><button type="button" className="button secondary compact" onClick={() => downloadSnapshot(run, verdictSeries.data.start, verdictSeries.data.end, { rps: verdictSeries.data.rps, p95: verdictSeries.data.p95, errors: verdictSeries.data.errors })}>
            <DownloadIcon />Prometheus snapshot (JSON)</button></li>}
          {grafanaLink && <li><a href={grafanaLink} target="_blank" rel="noopener noreferrer">This run in Grafana ↗</a></li>}
        </ul>
        <p className="muted">Live verdicts are a reading for the room. The gate evidence is the stored run from <code>loadtest/run-step.sh</code> (#24).</p>
      </div>}
    </section>}

    <div className="demo-panes">
      <section aria-label="Grafana dashboard panels">
        <header className="demo-pane-head">
          <h2>Grafana · {grafana.title}</h2>
          {grafanaLink && <a href={grafanaLink} target="_blank" rel="noopener noreferrer">Open in Grafana ↗</a>}
        </header>
        <p className="muted demo-pane-note">The dashboard's own panels and PromQL (1 m windows). Grafana refuses to be framed, so they are drawn here from the same Prometheus.</p>
        {GRAFANA_PANELS.map(id => {
          const panel = grafana.panels.find(item => item.id === id) as QueryPanel;
          return <div key={id} className="demo-panel" style={{ '--h': PANEL_HEIGHT } as CSSProperties}>
            <QueryPanelView dashboard={grafana} placed={placePanel(panel)} panel={panel} rangeSeconds={RANGE_SECONDS} refreshMs={REFRESH_MS} live={false} stepSeconds={STEP_SECONDS} />
          </div>;
        })}
      </section>
      <section aria-label="Raw Prometheus queries">
        <header className="demo-pane-head"><h2>Prometheus · raw queries</h2></header>
        <p className="muted demo-pane-note">Exactly what is measured: the API's <code>http_request_duration_seconds</code>, 10 s windows (scraped every 2 s); cAdvisor and postgres_exporter, 30 s windows.</p>
        {demo.panels.map(item => {
          const panel = item as QueryPanel;
          return <div key={panel.id} className="demo-raw">
            <div className="demo-panel" style={{ '--h': PANEL_HEIGHT } as CSSProperties}>
              <QueryPanelView dashboard={demo} placed={placePanel(panel)} panel={panel} rangeSeconds={RANGE_SECONDS} refreshMs={REFRESH_MS} live={false} stepSeconds={STEP_SECONDS} />
            </div>
            {panel.targets.filter(target => !/^[\d.]+$/.test(target.expr)).map(target => <pre key={target.refId} className="demo-promql">{target.expr}</pre>)}
          </div>;
        })}
      </section>
    </div>
  </main>;
}
