import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { CodeIcon, ExclamationTriangleIcon, InfoCircledIcon } from '@radix-ui/react-icons';
import { errorMessage } from '../../lib/http';
import type { QueryPanel, Unit } from './dashboards';
import { formatUnit, tickDecimals, ticks } from './format';

/** Grafana's palette-classic order. */
const PALETTE = ['#73BF69', '#F2CC0C', '#8AB8FF', '#FF780A', '#F2495C', '#5794F2', '#B877D9', '#705DA0', '#37872D', '#FADE2A', '#447EBC', '#C15C17', '#890F02', '#0A437C', '#6D1F62'];
export const seriesColor = (index: number) => PALETTE[index % PALETTE.length];
const THRESHOLD_COLORS = { green: '#73BF69', red: '#F2495C' } as const;

export interface NamedSeries { name: string; color: string; points: readonly [number, number][]; labels: Readonly<Record<string, string>> }
export interface TimeRange { start: number; end: number; step: number }
export interface PanelQuery { refId: string; expr: string }

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setSize(previous => previous.width === element.clientWidth && previous.height === element.clientHeight
      ? previous : { width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

const lastValue = (points: readonly [number, number][]) => {
  for (let index = points.length - 1; index >= 0; index -= 1) if (Number.isFinite(points[index][1])) return points[index][1];
  return null;
};
const maxValue = (points: readonly [number, number][]) => points.reduce<number | null>((max, [, value]) => Number.isFinite(value) && (max === null || value > max) ? value : max, null);

/** Panel chrome: title, description, PromQL inspector, error/loading state. */
export function PanelFrame({ title, description, queries, error, loading, children }: {
  title: string; description?: string; queries: readonly PanelQuery[]; error: unknown; loading: boolean; children: ReactNode;
}) {
  const [showQuery, setShowQuery] = useState(false);
  return <section className="monitor-panel-frame" aria-label={title}>
    <header className="monitor-panel-head">
      <h3 title={title}>{title}</h3>
      {description && <span className="monitor-panel-icon" title={description} aria-label={description} role="img"><InfoCircledIcon /></span>}
      {error != null && <span className="monitor-panel-icon" data-tone="error" title={errorMessage(error)} aria-label={`Query error: ${errorMessage(error)}`} role="img"><ExclamationTriangleIcon /></span>}
      {loading && <span className="monitor-panel-loading" role="status" aria-label="Loading panel" />}
      <button type="button" className="monitor-panel-icon monitor-query-toggle" aria-pressed={showQuery} aria-label={`PromQL for ${title}`}
        title="Show the PromQL this panel runs" onClick={() => setShowQuery(value => !value)}><CodeIcon /></button>
    </header>
    <div className="monitor-panel-body">
      {children}
      {showQuery && <div className="monitor-query" role="region" aria-label={`PromQL for ${title}`}>
        {queries.map(query => <div key={query.refId}><span className="monitor-query-ref">{query.refId}</span><pre tabIndex={0}>{query.expr}</pre></div>)}
      </div>}
    </div>
  </section>;
}

export function NoData({ error }: { error?: unknown }) {
  return <div className="monitor-nodata">{error != null ? <span data-tone="error">{errorMessage(error)}</span> : 'No data'}</div>;
}

function timeLabel(seconds: number, withSeconds: boolean): string {
  const date = new Date(seconds * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}${withSeconds ? `:${pad(date.getSeconds())}` : ''}`;
}

const TIME_TICKS = [10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400];

/** Grafana timeseries: lines, nice axes, multi-series tooltip and a table legend (Last *, Max). */
export function TimeseriesChart({ series, range, unit, min, max }: {
  series: readonly NamedSeries[]; range: TimeRange; unit: Unit; min?: number; max?: number;
}) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [hover, setHover] = useState<number | null>(null);
  const [plotRef, size] = useElementSize<HTMLDivElement>();
  const visible = series.filter(item => !hidden.has(item.name));

  const geometry = useMemo(() => {
    let low = Infinity;
    let high = -Infinity;
    for (const item of visible) for (const [, value] of item.points) if (Number.isFinite(value)) { low = Math.min(low, value); high = Math.max(high, value); }
    if (low === Infinity) { low = 0; high = 1; }
    let yMin = min ?? (low >= 0 ? 0 : low);
    let yMax = max ?? high;
    if (yMax <= yMin) yMax = yMin + (yMin === 0 ? 1 : Math.abs(yMin));
    const rows = Math.max(2, Math.floor((size.height - 26) / 36));
    let yTicks = ticks(yMin, yMax, rows);
    if (max === undefined && yTicks.length > 1 && yTicks[yTicks.length - 1] < yMax) {
      yTicks = [...yTicks, Number((yTicks[yTicks.length - 1] + yTicks[1] - yTicks[0]).toPrecision(12))];
    }
    if (max === undefined) yMax = Math.max(yMax, yTicks[yTicks.length - 1]);
    if (min === undefined) yMin = Math.min(yMin, yTicks[0]);
    const decimals = tickDecimals(yTicks, unit);
    const labels = yTicks.map(value => formatUnit(value, unit, decimals));
    const left = Math.max(...labels.map(label => label.length)) * 6.4 + 10;
    return { yMin, yMax, yTicks, labels, left };
  }, [visible, size.height, unit, min, max]);

  const { yMin, yMax, yTicks, labels, left } = geometry;
  const top = 6;
  const bottom = 20;
  const right = 10;
  const plotWidth = Math.max(1, size.width - left - right);
  const plotHeight = Math.max(1, size.height - top - bottom);
  const span = Math.max(1, range.end - range.start);
  const x = (time: number) => left + ((time - range.start) / span) * plotWidth;
  const y = (value: number) => top + (1 - (Math.min(Math.max(value, yMin), yMax) - yMin) / (yMax - yMin)) * plotHeight;
  const timeStep = TIME_TICKS.find(candidate => span / candidate <= Math.max(2, plotWidth / 90)) ?? 86400;
  const xTicks: number[] = [];
  for (let time = Math.ceil(range.start / timeStep) * timeStep; time <= range.end; time += timeStep) xTicks.push(time);

  function path(points: readonly [number, number][]): string {
    let d = '';
    let previous: number | null = null;
    for (const [time, value] of points) {
      if (!Number.isFinite(value)) { previous = null; continue; }
      const gap = previous === null || time - previous > range.step * 1.5;
      d += `${gap ? 'M' : 'L'}${x(time).toFixed(1)},${y(value).toFixed(1)}`;
      previous = time;
    }
    return d;
  }

  function move(event: MouseEvent<SVGRectElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const time = range.start + ((event.clientX - bounds.left) / Math.max(1, bounds.width)) * span;
    setHover(Math.round((time - range.start) / range.step) * range.step + range.start);
  }

  const hoverRows = hover === null ? [] : visible.flatMap(item => {
    const point = item.points.find(([time]) => Math.abs(time - hover) < range.step / 2);
    // NaN is Prometheus' 0/0, e.g. histogram_quantile over a window with no requests: a gap, not a value.
    return point && Number.isFinite(point[1]) ? [{ item, value: point[1], time: point[0] }] : [];
  });
  const hoverTime = hoverRows[0]?.time ?? hover;

  function toggle(name: string) {
    setHidden(current => {
      const onlyThis = series.every(item => item.name === name || current.has(item.name)) && !current.has(name);
      return onlyThis ? new Set() : new Set(series.filter(item => item.name !== name).map(item => item.name));
    });
  }

  return <div className="monitor-timeseries">
    <div className="monitor-plot" ref={plotRef}>
      {size.width > 0 && <svg width={size.width} height={size.height} role="img" aria-label="Time series chart">
        {yTicks.map((value, index) => <g key={value}>
          <line className="monitor-grid-line" x1={left} x2={left + plotWidth} y1={y(value)} y2={y(value)} />
          <text className="monitor-axis" x={left - 6} y={y(value)} textAnchor="end" dominantBaseline="middle">{labels[index]}</text>
        </g>)}
        {xTicks.map(time => <g key={time}>
          <line className="monitor-grid-line" x1={x(time)} x2={x(time)} y1={top} y2={top + plotHeight} />
          <text className="monitor-axis" x={x(time)} y={size.height - 4} textAnchor="middle">{timeLabel(time, timeStep < 60)}</text>
        </g>)}
        {visible.map(item => <path key={item.name} d={path(item.points)} fill="none" stroke={item.color} strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
        {hoverTime !== null && <line className="monitor-crosshair" x1={x(hoverTime)} x2={x(hoverTime)} y1={top} y2={top + plotHeight} />}
        {hoverRows.map(row => <circle key={row.item.name} cx={x(row.time)} cy={y(row.value)} r={3} fill={row.item.color} />)}
        <rect x={left} y={top} width={plotWidth} height={plotHeight} fill="transparent" onMouseMove={move} onMouseLeave={() => setHover(null)} />
      </svg>}
      {hoverTime !== null && hoverRows.length > 0 && <div className="monitor-tooltip" role="tooltip"
        style={x(hoverTime) > size.width / 2 ? { right: size.width - x(hoverTime) + 12 } : { left: x(hoverTime) + 12 }}>
        <div className="monitor-tooltip-time">{new Date(hoverTime * 1000).toLocaleString()}</div>
        {hoverRows.map(row => <div key={row.item.name} className="monitor-tooltip-row">
          <i style={{ background: row.item.color }} /><span>{row.item.name}</span><b>{formatUnit(row.value, unit)}</b>
        </div>)}
      </div>}
    </div>
    <table className="monitor-legend">
      <thead><tr><th scope="col">Name</th><th scope="col">Last *</th><th scope="col">Max</th></tr></thead>
      <tbody>{series.map(item => {
        const last = lastValue(item.points);
        const peak = maxValue(item.points);
        return <tr key={item.name} data-hidden={hidden.has(item.name)}>
          <th scope="row"><button type="button" onClick={() => toggle(item.name)} title="Click to show only this series; click again to show all">
            <i style={{ background: item.color }} />{item.name}</button></th>
          <td>{last === null ? '—' : formatUnit(last, unit)}</td>
          <td>{peak === null ? '—' : formatUnit(peak, unit)}</td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

/** Grafana stat: last non-null value per series, threshold colour, area sparkline. */
export function StatValues({ series, panel }: { series: readonly NamedSeries[]; panel: QueryPanel }) {
  const steps = panel.thresholds ?? [{ color: 'green', value: null }];
  return <div className="monitor-stat">
    {series.map(item => {
      const value = lastValue(item.points);
      const step = [...steps].reverse().find(candidate => candidate.value === null || (value !== null && value >= candidate.value)) ?? steps[0];
      const color = THRESHOLD_COLORS[step.color];
      const finite = item.points.filter(([, sample]) => Number.isFinite(sample));
      const low = Math.min(...finite.map(([, sample]) => sample));
      const high = Math.max(...finite.map(([, sample]) => sample));
      const t0 = finite[0]?.[0] ?? 0;
      const t1 = finite[finite.length - 1]?.[0] ?? 1;
      const spark = finite.length > 1 ? finite.map(([time, sample], index) =>
        `${index ? 'L' : 'M'}${(((time - t0) / Math.max(1, t1 - t0)) * 100).toFixed(2)},${(40 - (high > low ? (sample - low) / (high - low) : 0.5) * 30).toFixed(2)}`).join('') : '';
      return <div key={item.name} className="monitor-stat-item">
        {spark && <svg className="monitor-stat-spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
          <path d={`${spark}L100,40L0,40Z`} fill={color} fillOpacity={0.18} stroke="none" />
          <path d={spark} fill="none" stroke={color} strokeWidth={1} vectorEffect="non-scaling-stroke" />
        </svg>}
        {series.length > 1 && <span className="monitor-stat-name">{item.name}</span>}
        <span className="monitor-stat-value" style={{ color }}>{value === null ? 'No data' : formatUnit(value, panel.unit)}</span>
      </div>;
    })}
  </div>;
}

/** Grafana table for an instant query: label columns plus the value, sorted by value descending. */
export function InstantTable({ series, panel }: { series: readonly NamedSeries[]; panel: QueryPanel }) {
  const labelNames = [...new Set(series.flatMap(item => Object.keys(item.labels)))].filter(name => name !== '__name__');
  const rows = series.map(item => ({ labels: item.labels, value: item.points[item.points.length - 1]?.[1] ?? NaN }))
    .sort((a, b) => (Number.isFinite(b.value) ? b.value : -Infinity) - (Number.isFinite(a.value) ? a.value : -Infinity));
  const rename = panel.columns?.rename ?? {};
  return <div className="monitor-table-wrap" tabIndex={0}>
    <table className="monitor-table">
      <thead><tr>{labelNames.map(name => <th key={name} scope="col">{rename[name] ?? name}</th>)}<th scope="col">{rename.Value ?? 'Value'}</th></tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index}>
        {labelNames.map(name => <td key={name} className="mono">{row.labels[name] ?? ''}</td>)}
        <td>{formatUnit(row.value, panel.columns?.units?.Value ?? panel.unit)}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
