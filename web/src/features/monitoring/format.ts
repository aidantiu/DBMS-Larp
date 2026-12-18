import type { Unit } from './dashboards';

// Grafana-equivalent value formatting for the units the DBMS dashboards use.

function trimmed(value: number, decimals: number): string {
  return value.toFixed(decimals).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

/** Decimals Grafana-like: more for small magnitudes, none at 100 and above. */
function auto(value: number, decimals?: number): string {
  if (decimals !== undefined) return trimmed(value, decimals);
  const abs = Math.abs(value);
  if (abs === 0) return '0';
  if (abs >= 100) return trimmed(value, 0);
  if (abs >= 10) return trimmed(value, 1);
  if (abs >= 1) return trimmed(value, 2);
  return trimmed(value, Math.min(6, 2 - Math.floor(Math.log10(abs))));
}

function scaled(value: number, steps: readonly string[], base: number, decimals?: number): string {
  let index = 0;
  let current = value;
  while (Math.abs(current) >= base && index < steps.length - 1) {
    current /= base;
    index += 1;
  }
  const suffix = steps[index];
  return `${auto(current, decimals)}${suffix ? ` ${suffix}` : ''}`;
}

function seconds(value: number, decimals?: number): string {
  const abs = Math.abs(value);
  if (abs === 0) return '0 s';
  if (abs < 0.000001) return `${auto(value * 1e9, decimals)} ns`;
  if (abs < 0.001) return `${auto(value * 1e6, decimals)} µs`;
  if (abs < 1) return `${auto(value * 1000, decimals)} ms`;
  if (abs < 60) return `${auto(value, decimals)} s`;
  if (abs < 3600) return `${auto(value / 60, decimals)} min`;
  if (abs < 86400) return `${auto(value / 3600, decimals)} hour`;
  return `${auto(value / 86400, decimals)} day`;
}

const COUNT = ['', 'K', 'Mil', 'Bil', 'Tri'];
const RATE = ['', 'K', 'M', 'B', 'T'];
const IEC = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];

/** Formats a value in a Grafana unit. `decimals` fixes the precision (axis ticks). */
export function formatUnit(value: number, unit: Unit, decimals?: number): string {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? 'NaN' : value > 0 ? '+Inf' : '-Inf';
  switch (unit) {
    case 'string': return String(value);
    case 'none': return auto(value, decimals);
    case 'short': return scaled(value, COUNT, 1000, decimals);
    case 'reqps': return `${scaled(value, RATE, 1000, decimals)} req/s`;
    case 'ops': return `${scaled(value, RATE, 1000, decimals)} ops/s`;
    case 'percentunit': return `${auto(value * 100, decimals)}%`;
    case 's': return seconds(value, decimals);
    case 'bytes': return scaled(value, IEC, 1024, decimals);
  }
}

/** Grafana's legend: `{{label}}` placeholders, else `metric{k="v", …}`. */
export function seriesName(labels: Readonly<Record<string, string>>, legendFormat: string | undefined, expr: string): string {
  if (legendFormat) return legendFormat.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => labels[name] ?? '');
  const { __name__: metric = '', ...rest } = labels;
  const pairs = Object.entries(rest).map(([key, value]) => `${key}="${value}"`);
  if (!metric && pairs.length === 0) return expr;
  return `${metric}{${pairs.join(', ')}}`;
}

const NICE_STEPS = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600, 900, 1200, 1800, 3600, 7200, 10800, 21600, 43200, 86400];
/** Grafana's Prometheus datasource default minimum interval (scrape interval). */
export const MIN_STEP_SECONDS = 15;

/** Query resolution: range / data points, rounded up to a nice interval, never under 15 s. */
export function queryStep(rangeSeconds: number, maxPoints: number): number {
  const raw = Math.max(MIN_STEP_SECONDS, rangeSeconds / Math.max(1, maxPoints));
  return NICE_STEPS.find(step => step >= raw) ?? Math.ceil(raw / 86400) * 86400;
}

/** Real time: the last 2 minutes at the API's 2 s scrape interval, polled every 2 s. */
export const LIVE = { from: 'live', seconds: 120, stepSeconds: 2, refreshMs: 2000 } as const;

export const RANGES = [
  { from: LIVE.from, label: 'Real time (2 s polling)', seconds: LIVE.seconds },
  { from: 'now-5m', label: 'Last 5 minutes', seconds: 300 },
  { from: 'now-15m', label: 'Last 15 minutes', seconds: 900 },
  { from: 'now-30m', label: 'Last 30 minutes', seconds: 1800 },
  { from: 'now-1h', label: 'Last 1 hour', seconds: 3600 },
  { from: 'now-3h', label: 'Last 3 hours', seconds: 10800 },
  { from: 'now-6h', label: 'Last 6 hours', seconds: 21600 },
  { from: 'now-12h', label: 'Last 12 hours', seconds: 43200 },
  { from: 'now-24h', label: 'Last 24 hours', seconds: 86400 },
] as const;

export const REFRESH = [
  { value: 'off', label: 'Off', ms: 0 },
  { value: '5s', label: '5s', ms: 5000 },
  { value: '10s', label: '10s', ms: 10000 },
  { value: '30s', label: '30s', ms: 30000 },
  { value: '1m', label: '1m', ms: 60000 },
  { value: '5m', label: '5m', ms: 300000 },
] as const;

/** Nice tick values covering [min, max], about `count` of them. */
export function ticks(min: number, max: number, count: number): number[] {
  if (!(max > min)) return [min];
  const rough = (max - min) / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map(factor => factor * power).find(candidate => candidate >= rough) ?? 10 * power;
  const result: number[] = [];
  for (let value = Math.ceil(min / step) * step; value <= max + step * 1e-9; value += step) result.push(Number(value.toPrecision(12)));
  return result;
}

/** Decimals needed to tell adjacent ticks apart. */
export function tickDecimals(values: readonly number[], unit: Unit): number | undefined {
  if (values.length < 2 || unit === 'bytes' || unit === 's' || unit === 'short' || unit === 'reqps' || unit === 'ops') return undefined;
  const step = Math.abs(values[1] - values[0]) * (unit === 'percentunit' ? 100 : 1);
  return Math.max(0, -Math.floor(Math.log10(step)));
}
