import type { CSSProperties } from 'react';
import { keepPreviousData, useQueries, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeftIcon, PlayIcon, ReloadIcon } from '@radix-ui/react-icons';
import { ALL, DASHBOARDS, interpolate, interpolateTitle, type Dashboard, type GridPos, type Panel, type QueryPanel, type Variable, type VariableValues } from './dashboards';
import { LIVE, queryStep, RANGES, REFRESH, seriesName } from './format';
import { queryTarget, variableValues } from './api';
import { InstantTable, NoData, PanelFrame, StatValues, TimeseriesChart, seriesColor, type NamedSeries, type TimeRange } from './Panels';
import './monitoring.css';

export interface Placed { key: string; panel: Panel; title: string; gridPos: GridPos; values: VariableValues; emptyRepeat: boolean }

/** A panel as authored, unrepeated: its own title, grid position and the given variable values. */
export function placePanel(panel: Panel, values: VariableValues = {}): Placed {
  return { key: String(panel.id), panel, title: interpolateTitle(panel.title, values), gridPos: panel.gridPos, values, emptyRepeat: false };
}

/** Grafana's repeat layout: copies go left to right, `max(24 / n, 24 / maxPerRow)` wide, and push later panels down. */
function layout(dashboard: Dashboard, values: VariableValues, repeatValues: Readonly<Record<string, readonly string[]>>): Placed[] {
  const placed: Placed[] = [];
  const pushes: { below: number; rows: number }[] = [];
  const ordered = [...dashboard.panels].sort((a, b) => a.gridPos.y - b.gridPos.y || a.gridPos.x - b.gridPos.x);
  for (const panel of ordered) {
    const shift = pushes.filter(push => panel.gridPos.y >= push.below).reduce((total, push) => total + push.rows, 0);
    const base = { ...panel.gridPos, y: panel.gridPos.y + shift };
    const repeat = panel.type !== 'row' ? panel.repeat : undefined;
    if (!repeat) {
      placed.push({ ...placePanel(panel, values), gridPos: base });
      continue;
    }
    const copies = repeatValues[repeat] ?? [];
    if (copies.length === 0) {
      placed.push({ key: String(panel.id), panel, title: panel.title, gridPos: base, values, emptyRepeat: true });
      continue;
    }
    const maxPerRow = (panel.type !== 'row' && panel.maxPerRow) || 4;
    const width = Math.max(24 / copies.length, 24 / maxPerRow);
    let x = 0;
    let y = base.y;
    copies.forEach(value => {
      if (x + width > 24) { x = 0; y += base.h; }
      const copyValues = { ...values, [repeat]: [value] };
      placed.push({ key: `${panel.id}:${value}`, panel, title: interpolateTitle(panel.title, copyValues), gridPos: { x, y, w: width, h: base.h }, values: copyValues, emptyRepeat: false });
      x += width;
    });
    pushes.push({ below: panel.gridPos.y + panel.gridPos.h, rows: y - base.y });
  }
  return placed;
}

function selectedValues(params: URLSearchParams, variables: readonly Variable[]): Record<string, string[]> {
  return Object.fromEntries(variables.map(variable => [variable.name, params.getAll(`var-${variable.name}`).filter(value => value !== ALL)]));
}

export function QueryPanelView({ dashboard, placed, panel, rangeSeconds, refreshMs, live, stepSeconds }: {
  dashboard: Dashboard; placed: Placed; panel: QueryPanel; rangeSeconds: number; refreshMs: number; live: boolean;
  /** Fixed resolution, overriding the Grafana-like step from range and width. */
  stepSeconds?: number;
}) {
  const queries = panel.targets.map(target => {
    try {
      return { refId: target.refId, expr: interpolate(target.expr, dashboard.variables, placed.values) };
    } catch (error) {
      return { refId: target.refId, expr: error instanceof Error ? error.message : String(error) };
    }
  });
  // Grafana's maxDataPoints is the panel width in pixels; this approximates it from the grid.
  // Real time drops the 15 s floor to the API's 2 s scrape interval.
  const step = stepSeconds ?? (live ? LIVE.stepSeconds : queryStep(rangeSeconds, Math.round((placed.gridPos.w / 24) * 1280)));
  const results = useQueries({
    queries: panel.targets.map(target => ({
      queryKey: ['monitoring', dashboard.uid, panel.id, target.refId, placed.values, rangeSeconds, step],
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        // Align to the step, as Grafana does, so every target of a panel shares timestamps.
        const end = Math.floor(Date.now() / 1000 / step) * step;
        const start = end - rangeSeconds;
        const series = await queryTarget({ dashboard: dashboard.uid, panel: panel.id, refId: target.refId, values: placed.values, start, end, step }, signal);
        return { series, range: { start, end, step } satisfies TimeRange };
      },
      refetchInterval: refreshMs || false,
      placeholderData: keepPreviousData,
      enabled: !placed.emptyRepeat,
    })),
  });
  const error = results.find(result => result.error)?.error ?? null;
  const loading = results.some(result => result.isFetching);
  const range = results.find(result => result.data)?.data?.range;
  const named: NamedSeries[] = [];
  results.forEach((result, index) => {
    const target = panel.targets[index];
    for (const item of result.data?.series ?? []) {
      named.push({ name: seriesName(item.labels, target.legendFormat, queries[index].expr), color: seriesColor(named.length), points: item.points, labels: item.labels });
    }
  });
  const hasData = named.some(item => item.points.length > 0);

  return <PanelFrame title={placed.title} description={panel.description} queries={queries} error={error} loading={loading}>
    {placed.emptyRepeat ? <div className="monitor-nodata">No values for ${panel.repeat}</div>
      : !hasData || !range ? <NoData error={results.every(result => result.error) ? error : undefined} />
      : panel.type === 'stat' ? <StatValues series={named} panel={panel} />
      : panel.type === 'table' ? <InstantTable series={named} panel={panel} />
      : <TimeseriesChart series={named} range={range} unit={panel.unit} min={panel.min} max={panel.max} />}
  </PanelFrame>;
}

function VariablePicker({ dashboard, variable, options, selected, onChange }: {
  dashboard: Dashboard; variable: Variable; options: readonly string[] | undefined; selected: readonly string[]; onChange: (values: string[]) => void;
}) {
  const all = selected.length === 0;
  return <details className="monitor-variable">
    <summary><span className="monitor-variable-label">{variable.label}</span><span className="monitor-variable-value">{all ? 'All' : selected.join(' + ')}</span></summary>
    <fieldset aria-label={`${variable.label} values`}>
      <label><input type="checkbox" checked={all} onChange={() => onChange([])} />All</label>
      {options === undefined ? <span className="muted">Loading values…</span>
        : options.length === 0 ? <span className="muted">No values in {dashboard.title}</span>
        : options.map(option => <label key={option}><input type="checkbox" checked={selected.includes(option)}
            onChange={event => onChange(event.target.checked ? [...selected, option] : selected.filter(value => value !== option))} />{option}</label>)}
    </fieldset>
  </details>;
}

export function MonitoringPage({ isMock }: { isMock: boolean }) {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const dashboard = DASHBOARDS[0];
  const from = RANGES.find(range => range.from === params.get('from')) ?? RANGES.find(range => range.from === dashboard.from)!;
  const refresh = REFRESH.find(option => option.value === params.get('refresh')) ?? REFRESH.find(option => option.value === dashboard.refresh)!;
  const live = from.from === LIVE.from;
  const refreshMs = live ? LIVE.refreshMs : refresh.ms;
  const values = selectedValues(params, dashboard.variables);

  const options = useQueries({
    queries: dashboard.variables.map(variable => ({
      queryKey: ['monitoring', 'labels', dashboard.uid, variable.name, from.seconds],
      queryFn: ({ signal }: { signal: AbortSignal }) => {
        const end = Math.floor(Date.now() / 1000);
        return variableValues(dashboard.uid, variable.name, end - from.seconds, end, signal);
      },
    })),
  });
  // A repeated panel gets one copy per selected value, or per known value when All is selected.
  const placed = layout(dashboard, values, Object.fromEntries(dashboard.variables.map((variable, index) =>
    [variable.name, values[variable.name].length ? values[variable.name] : options[index].data ?? []])));
  const labelError = options.find(option => option.error)?.error;

  function update(change: (next: URLSearchParams) => void) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      change(next);
      return next;
    }, { replace: true });
  }

  return <main className="monitor-page">
    <header className="monitor-header">
      <div className="monitor-title">
        <Link to="/admin" className="monitor-back"><ArrowLeftIcon />Benchmark console</Link>
        <h1>{dashboard.title}</h1>
        <p className="muted">Prometheus on Host B, read through this server: the same panels and PromQL as the Grafana dashboard, no Grafana login.</p>
      </div>
      <div className="monitor-controls">
        <label className="field">Time range
          <select value={from.from} onChange={event => update(next => next.set('from', event.target.value))}>
            {RANGES.map(range => <option key={range.from} value={range.from}>{range.label}</option>)}
          </select>
        </label>
        <label className="field">Auto refresh
          {live
            ? <select value="live" disabled title="Real time polls every 2 s"><option value="live">2s (real time)</option></select>
            : <select value={refresh.value} onChange={event => update(next => next.set('refresh', event.target.value))}>
              {REFRESH.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>}
        </label>
        <button type="button" className="button secondary compact" onClick={() => void queryClient.invalidateQueries({ queryKey: ['monitoring'] })}>
          <ReloadIcon />Refresh
        </button>
        <Link to="/demo" className="button compact"><PlayIcon />Live load test</Link>
      </div>
    </header>
    {isMock && <p className="monitor-banner" role="note"><strong>SYNTHETIC — not benchmark evidence.</strong> Mock mode serves generated series; no Prometheus is read.</p>}
    {dashboard.variables.length > 0 && <div className="monitor-variables">
      {dashboard.variables.map((variable, index) => <VariablePicker key={variable.name} dashboard={dashboard} variable={variable}
        options={options[index].data} selected={values[variable.name]}
        onChange={next => update(search => { search.delete(`var-${variable.name}`); next.forEach(value => search.append(`var-${variable.name}`, value)); })} />)}
      {labelError != null && <span className="monitor-variable-error" role="alert">Could not load variable values.</span>}
    </div>}
    <div className="monitor-grid">
      {placed.map(item => {
        const style = { '--x': item.gridPos.x + 1, '--y': item.gridPos.y + 1, '--w': item.gridPos.w, '--h': item.gridPos.h } as CSSProperties;
        if (item.panel.type === 'row') return <h2 key={item.key} className="monitor-row" style={style}>{item.title}</h2>;
        return <div key={item.key} className="monitor-panel" style={style}>
          <QueryPanelView dashboard={dashboard} placed={item} panel={item.panel} rangeSeconds={from.seconds} refreshMs={refreshMs} live={live} />
        </div>;
      })}
    </div>
  </main>;
}
