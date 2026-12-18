import type { CSSProperties } from 'react';
import { keepPreviousData, useQueries, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeftIcon, ChevronDownIcon, ReloadIcon } from '@radix-ui/react-icons';
import { ALL, DASHBOARDS, interpolate, interpolateTitle, type Dashboard, type GridPos, type Panel, type QueryPanel, type Variable, type VariableValues } from './dashboards';
import { LIVE, queryStep, RANGES, REFRESH, seriesName } from './format';
import { queryTarget, variableValues } from './api';
import { InstantTable, NoData, PanelFrame, StatValues, TimeseriesChart, seriesColor, type NamedSeries, type TimeRange } from './Panels';
import { colors, transition, ui } from '../../lib/styles';

const backLink = `inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium no-underline hover:underline [&_svg]:size-3.5 [&_svg]:shrink-0 ${colors.accentText} ${colors.hoverSurface} ${transition}`;
const toolbarField = `flex min-w-0 max-w-full items-center gap-2 text-xs font-medium whitespace-nowrap ${colors.muted}`;
const toolbarSelect = `${ui.control} h-8! min-h-8! w-auto! min-w-0 max-w-full rounded-lg! px-2.5! py-0! text-[13px]! ${transition}`;
const refreshButton = `${ui.secondaryButton} h-8! min-h-8! rounded-lg! px-2.5! py-0! text-[13px]! [&_svg]:size-3.5! active:scale-[0.98] motion-reduce:active:scale-100 no-motion:active:scale-100`;

interface Placed { key: string; panel: Panel; title: string; gridPos: GridPos; values: VariableValues; emptyRepeat: boolean }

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
      placed.push({ key: String(panel.id), panel, title: interpolateTitle(panel.title, values), gridPos: base, values, emptyRepeat: false });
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

function QueryPanelView({ dashboard, placed, panel, rangeSeconds, refreshMs, live }: {
  dashboard: Dashboard; placed: Placed; panel: QueryPanel; rangeSeconds: number; refreshMs: number; live: boolean;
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
  const step = live ? LIVE.stepSeconds : queryStep(rangeSeconds, Math.round((placed.gridPos.w / 24) * 1280));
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
    {placed.emptyRepeat ? <div className={`grid flex-1 place-items-center overflow-auto p-1 text-center text-[13px] ${colors.muted}`}>No values for ${panel.repeat}</div>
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
  const optionLabel = `flex min-h-8 cursor-pointer items-center gap-2.5 rounded-lg px-2 text-[13px] whitespace-nowrap ${colors.text} ${colors.hoverSurface} ${transition}`;
  return <details data-monitor-variable className="group relative">
    <summary className={`flex h-8 cursor-pointer list-none items-center gap-2 rounded-lg border px-2.5 text-[13px] select-none ${colors.border} ${colors.composer} ${colors.hoverSurface} ${transition} [&::-webkit-details-marker]:hidden`}>
      <span className={`font-normal ${colors.muted}`}>{variable.label}</span>
      <span className={`max-w-[32ch] truncate font-medium ${colors.ink}`}>{all ? 'All' : selected.join(' + ')}</span>
      <ChevronDownIcon aria-hidden="true" className={`size-3.5 shrink-0 transition-transform duration-200 motion-reduce:duration-0 no-motion:duration-0 group-open:rotate-180 ${colors.muted}`} />
    </summary>
    <fieldset aria-label={`${variable.label} values`} className={`absolute top-[calc(100%+6px)] left-0 z-20 m-0 grid max-h-80 min-w-56 gap-0.5 overflow-auto rounded-lg border p-1.5 shadow-[0_12px_32px_rgb(0_0_0/.28)] light:shadow-[0_12px_32px_rgb(15_17_23/.12)] ${colors.border} ${colors.menu}`}>
      <label className={optionLabel}><input type="checkbox" className="accent-[#5865f2]" checked={all} onChange={() => onChange([])} />All</label>
      {options === undefined ? <span className={`px-2 py-1.5 text-[13px] ${colors.muted}`}>Loading values…</span>
        : options.length === 0 ? <span className={`px-2 py-1.5 text-[13px] ${colors.muted}`}>No values in {dashboard.title}</span>
        : options.map(option => <label key={option} className={optionLabel}><input type="checkbox" className="accent-[#5865f2]" checked={selected.includes(option)}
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

  return <main className={`min-h-dvh ${colors.canvas} ${colors.text}`}>
    <div className="mx-auto grid max-w-[1680px] gap-3 px-6 pb-12 max-[900px]:px-3 max-[900px]:pb-10">
      <header className={`flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b py-2 ${colors.border}`}>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Link to="/admin" className={backLink}><ArrowLeftIcon />Benchmark console</Link>
          <span className={`h-4 shrink-0 border-l max-[900px]:hidden ${colors.border}`} aria-hidden="true" />
          <h1 className={`m-0 truncate text-lg leading-6 font-semibold tracking-normal ${colors.ink}`}>{dashboard.title}</h1>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-2 max-[900px]:ml-0">
          <label className={toolbarField}>Time range
            <select className={toolbarSelect} value={from.from} onChange={event => update(next => next.set('from', event.target.value))}>
              {RANGES.map(range => <option key={range.from} value={range.from}>{range.label}</option>)}
            </select>
          </label>
          <label className={toolbarField}>Auto refresh
            {live
              ? <select className={toolbarSelect} value="live" disabled title="Real time polls every 2 s"><option value="live">2s (real time)</option></select>
              : <select className={toolbarSelect} value={refresh.value} onChange={event => update(next => next.set('refresh', event.target.value))}>
                {REFRESH.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>}
          </label>
          <button type="button" className={refreshButton} onClick={() => void queryClient.invalidateQueries({ queryKey: ['monitoring'] })}>
            <ReloadIcon />Refresh
          </button>
        </div>
      </header>
      <p className={`m-0 max-w-[90ch] text-[13px] leading-5 ${colors.muted}`}>Prometheus on Host B, read through this server: the same panels and PromQL as the Grafana dashboard, no Grafana login.</p>
      {isMock && <p className={`m-0 w-fit max-w-full rounded-lg px-3 py-1.5 text-[13px] leading-5 ${colors.warning} ${colors.warningSoft}`} role="note"><strong className="font-semibold">Synthetic, not benchmark evidence.</strong> Mock mode serves generated series; no Prometheus is read.</p>}
      {dashboard.variables.length > 0 && <div className="flex flex-wrap items-center gap-2">
        {dashboard.variables.map((variable, index) => <VariablePicker key={variable.name} dashboard={dashboard} variable={variable}
          options={options[index].data} selected={values[variable.name]}
          onChange={next => update(search => { search.delete(`var-${variable.name}`); next.forEach(value => search.append(`var-${variable.name}`, value)); })} />)}
        {labelError != null && <span className={`text-xs ${colors.danger}`} role="alert">Could not load variable values.</span>}
      </div>}
      <div className="grid auto-rows-[30px] grid-cols-[repeat(24,minmax(0,1fr))] gap-2 max-[900px]:grid-cols-[minmax(0,1fr)]">
        {placed.map(item => {
          // Grafana's grid: 24 columns, 30 px rows, 8 px gutters. Below 900 px only the starts are reset, so the row span (height) persists.
          const style: CSSProperties = { gridColumn: `${item.gridPos.x + 1} / span ${item.gridPos.w}`, gridRow: `${item.gridPos.y + 1} / span ${item.gridPos.h}` };
          const placement = 'min-h-0 min-w-0 max-[900px]:col-start-1! max-[900px]:col-end-2! max-[900px]:row-start-auto!';
          if (item.panel.type === 'row') return <h2 key={item.key} className={`${placement} m-0 self-end pb-0.5 text-[14px] leading-5 font-semibold tracking-[-0.01em] ${colors.ink}`} style={style}>{item.title}</h2>;
          return <div key={item.key} className={placement} style={style}>
            <QueryPanelView dashboard={dashboard} placed={item} panel={item.panel} rangeSeconds={from.seconds} refreshMs={refreshMs} live={live} />
          </div>;
        })}
      </div>
    </div>
  </main>;
}
