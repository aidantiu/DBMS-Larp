// The four "DBMS / *" Grafana dashboards (platform-gitops
// components/kube-prometheus-stack/manifests/grafana-dbms-host-a-dashboard-configmap.yaml),
// rebuilt as data. The browser renders them; the monitoring proxy runs only these queries, so
// it is never an open Prometheus proxy. No DOM or Node APIs: both sides import this module.
//
// PromQL differs from the Grafana JSON only where that JSON reads labels the API does not
// export (api/middleware/metrics.go): the 5xx label is `code`, not `status`, and the resolved
// ablation step is the `mode` label (X-DB-Mode "2" is recorded as A11), not `step`.

export type Unit = 'none' | 'short' | 'reqps' | 'ops' | 'percentunit' | 's' | 'bytes' | 'string';
export type ThresholdColor = 'green' | 'red';

export interface Target {
  refId: string;
  expr: string;
  legendFormat?: string;
  /** Instant query at the end of the range (table panels). */
  instant?: boolean;
}

export interface GridPos { x: number; y: number; w: number; h: number }

interface PanelBase { id: number; title: string; gridPos: GridPos; description?: string }

export interface RowPanel extends PanelBase { type: 'row' }

export interface QueryPanel extends PanelBase {
  type: 'timeseries' | 'stat' | 'table';
  unit: Unit;
  targets: readonly Target[];
  min?: number;
  max?: number;
  /** Stat colour steps, ascending; the first step has no lower bound. */
  thresholds?: readonly { color: ThresholdColor; value: number | null }[];
  /** Repeat the panel horizontally for each value of this variable. */
  repeat?: string;
  maxPerRow?: number;
  /** Table panels: column renames and per-column units. */
  columns?: { rename?: Record<string, string>; units?: Record<string, Unit> };
}

export type Panel = RowPanel | QueryPanel;

export interface Variable {
  name: string;
  label: string;
  /** Prometheus label whose values are offered. */
  labelName: string;
  /** Series selector the values are read from (Grafana label_values). */
  match: string;
}

export interface Dashboard {
  uid: string;
  title: string;
  /** Default relative range, as in Grafana's `time.from` (`now-30m`). */
  from: string;
  refresh: string;
  variables: readonly Variable[];
  panels: readonly Panel[];
}

export const ALL = '$__all';

const API = 'job="dbms-api"';
const API_FILTER = `${API},mode=~"$mode",route=~"$route"`;
const PG = 'project="dbms",datname="dbms"';
const PG_CONTAINER = 'project="dbms",name="dbms-sut-postgres-1"';
const SUT = 'project="dbms",name=~"dbms-sut-.+"';
const LIVE = 'Needs go-api on host-a (empty until then).';
const UP: QueryPanel['thresholds'] = [{ color: 'red', value: null }, { color: 'green', value: 1 }];
const GREEN: QueryPanel['thresholds'] = [{ color: 'green', value: null }];
const quantile = (q: number, by: string, selector: string, metric = 'http_request_duration_seconds') =>
  `histogram_quantile(${q}, sum by (${by}) (rate(${metric}_bucket{${selector}}[1m])))`;
const variable = (name: string, labelName: string): Variable =>
  ({ name, label: name, labelName, match: `http_request_duration_seconds_count{${API}}` });

export const DASHBOARDS: readonly Dashboard[] = [
  {
    uid: 'dbms-api',
    title: 'DBMS / 1 API latency',
    from: 'now-30m',
    refresh: '10s',
    variables: [variable('mode', 'mode'), variable('route', 'route')],
    panels: [
      { id: 3, type: 'stat', title: 'API up', gridPos: { x: 0, y: 0, w: 6, h: 4 }, unit: 'none', thresholds: UP,
        targets: [{ refId: 'A', expr: `up{${API}}` }] },
      { id: 20, type: 'timeseries', title: 'Requests per second (total)', gridPos: { x: 6, y: 0, w: 9, h: 4 }, unit: 'reqps', description: LIVE,
        targets: [{ refId: 'A', expr: `sum(rate(http_request_duration_seconds_count{${API_FILTER}}[1m]))`, legendFormat: 'rps' }] },
      { id: 21, type: 'timeseries', title: 'Error rate (5xx share)', gridPos: { x: 15, y: 0, w: 9, h: 4 }, unit: 'percentunit',
        description: `5xx share from the \`code\` label of http_request_duration_seconds. ${LIVE}`,
        targets: [{ refId: 'A', legendFormat: 'errors',
          expr: `sum(rate(http_request_duration_seconds_count{${API_FILTER},code=~"5.."}[1m])) / clamp_min(sum(rate(http_request_duration_seconds_count{${API_FILTER}}[1m])), 1e-9)` }] },
      { id: 22, type: 'timeseries', title: 'Latency p50 / p95 / p99 (server side)', gridPos: { x: 0, y: 4, w: 12, h: 9 }, unit: 's',
        description: `Gate: server-side p95 under 100 ms (DBMS-Larp ADR-0025). ${LIVE}`,
        targets: [
          { refId: 'A', expr: quantile(0.5, 'le', API_FILTER), legendFormat: 'p50' },
          { refId: 'B', expr: quantile(0.95, 'le', API_FILTER), legendFormat: 'p95' },
          { refId: 'C', expr: quantile(0.99, 'le', API_FILTER), legendFormat: 'p99' },
        ] },
      { id: 23, type: 'timeseries', title: 'p95 by route', gridPos: { x: 12, y: 4, w: 12, h: 9 }, unit: 's', description: LIVE,
        targets: [{ refId: 'A', expr: quantile(0.95, 'le, route', API_FILTER), legendFormat: '{{route}}' }] },
      { id: 24, type: 'timeseries', title: 'RPS by route', gridPos: { x: 0, y: 13, w: 12, h: 8 }, unit: 'reqps', description: LIVE,
        targets: [{ refId: 'A', expr: `sum by (route) (rate(http_request_duration_seconds_count{${API_FILTER}}[1m]))`, legendFormat: '{{route}}' }] },
      { id: 25, type: 'timeseries', title: 'p95 by mode and step', gridPos: { x: 12, y: 13, w: 12, h: 8 }, unit: 's',
        description: `The \`mode\` label is the resolved step (Mode 1 = A0, Mode 2 = A11, Mode 3 = A13). ${LIVE}`,
        targets: [{ refId: 'A', expr: quantile(0.95, 'le, mode', API_FILTER), legendFormat: '{{mode}}' }] },
      { id: 26, type: 'timeseries', title: 'DB query p95 (db_query_duration_seconds)', gridPos: { x: 0, y: 21, w: 24, h: 7 }, unit: 's',
        description: `Database time per request, the X-Query-Time-Ms value. ${LIVE}`,
        targets: [{ refId: 'A', expr: quantile(0.95, 'le', API, 'db_query_duration_seconds'), legendFormat: 'db p95' }] },
    ],
  },
  {
    uid: 'dbms-postgres',
    title: 'DBMS / 2 Postgres',
    from: 'now-30m',
    refresh: '10s',
    variables: [],
    panels: [
      { id: 2, type: 'stat', title: 'Postgres up', gridPos: { x: 0, y: 0, w: 6, h: 4 }, unit: 'none', thresholds: UP,
        targets: [{ refId: 'A', expr: 'pg_up{project="dbms"}' }] },
      { id: 4, type: 'stat', title: 'Buffer hit ratio', gridPos: { x: 6, y: 0, w: 6, h: 4 }, unit: 'percentunit', thresholds: GREEN,
        targets: [{ refId: 'A', expr: `sum(rate(pg_stat_database_blks_hit{${PG}}[1m])) / clamp_min(sum(rate(pg_stat_database_blks_hit{${PG}}[1m])) + sum(rate(pg_stat_database_blks_read{${PG}}[1m])), 1)` }] },
      { id: 5, type: 'stat', title: 'Connections', gridPos: { x: 12, y: 0, w: 6, h: 4 }, unit: 'none', thresholds: GREEN,
        targets: [{ refId: 'A', expr: `sum(pg_stat_database_numbackends{${PG}})` }] },
      { id: 30, type: 'timeseries', title: 'Postgres CPU (cores, quota 2.5)', gridPos: { x: 18, y: 0, w: 6, h: 4 }, unit: 'none',
        targets: [
          { refId: 'A', expr: `sum(rate(container_cpu_usage_seconds_total{${PG_CONTAINER},cpu="total"}[30s]))`, legendFormat: 'used' },
          { refId: 'B', expr: `max(container_spec_cpu_quota{${PG_CONTAINER}} / container_spec_cpu_period{${PG_CONTAINER}})`, legendFormat: 'quota' },
        ] },
      { id: 14, type: 'timeseries', title: 'Transactions per second', gridPos: { x: 0, y: 4, w: 8, h: 8 }, unit: 'ops',
        targets: [
          { refId: 'A', expr: `sum(rate(pg_stat_database_xact_commit{${PG}}[1m]))`, legendFormat: 'commit' },
          { refId: 'B', expr: `sum(rate(pg_stat_database_xact_rollback{${PG}}[1m]))`, legendFormat: 'rollback' },
        ] },
      { id: 15, type: 'timeseries', title: 'Temp bytes and deadlocks', gridPos: { x: 8, y: 4, w: 8, h: 8 }, unit: 'none',
        targets: [
          { refId: 'A', expr: `sum(rate(pg_stat_database_temp_bytes{${PG}}[1m]))`, legendFormat: 'temp bytes/s' },
          { refId: 'B', expr: `sum(increase(pg_stat_database_deadlocks{${PG}}[5m]))`, legendFormat: 'deadlocks (5m)' },
        ] },
      { id: 16, type: 'timeseries', title: 'Locks by mode', gridPos: { x: 16, y: 4, w: 8, h: 8 }, unit: 'none',
        targets: [{ refId: 'A', expr: `sum by (mode) (pg_locks_count{${PG}})`, legendFormat: '{{mode}}' }] },
      { id: 31, type: 'timeseries', title: 'Dead tuples by table (bloat, ADR-0022)', gridPos: { x: 0, y: 12, w: 12, h: 8 }, unit: 'short',
        targets: [{ refId: 'A', expr: `topk(10, sum by (relname) (pg_stat_user_tables_n_dead_tup{${PG}}))`, legendFormat: '{{relname}}' }] },
      { id: 32, type: 'timeseries', title: 'Autovacuum runs (10m)', gridPos: { x: 12, y: 12, w: 12, h: 8 }, unit: 'short',
        description: 'Zero on *_raw tables until A1b: autovacuum is off there (ADR-0022).',
        targets: [{ refId: 'A', expr: `sum by (relname) (increase(pg_stat_user_tables_autovacuum_count{${PG}}[10m]))`, legendFormat: '{{relname}}' }] },
      { id: 99, type: 'table', title: 'Top statements by total time (5m)', gridPos: { x: 0, y: 20, w: 24, h: 9 }, unit: 's',
        columns: { rename: { Value: 'Total time (5m)' }, units: { queryid: 'string' } },
        targets: [{ refId: 'A', expr: 'topk(15, sum by (queryid) (increase(pg_stat_statements_seconds_total{project="dbms"}[5m])))', instant: true }] },
    ],
  },
  {
    uid: 'dbms-containers',
    title: 'DBMS / 3 Containers',
    from: 'now-30m',
    refresh: '10s',
    variables: [],
    panels: [
      { id: 10, type: 'timeseries', title: 'CPU used vs quota (cores)', gridPos: { x: 0, y: 0, w: 12, h: 9 }, unit: 'none',
        targets: [
          { refId: 'A', expr: `sum by (name) (rate(container_cpu_usage_seconds_total{${SUT},cpu="total"}[30s]))`, legendFormat: '{{name}} used' },
          { refId: 'B', expr: `max by (name) (container_spec_cpu_quota{${SUT}} / container_spec_cpu_period{${SUT}})`, legendFormat: '{{name}} quota' },
        ] },
      { id: 11, type: 'timeseries', title: 'CPU throttled periods', gridPos: { x: 12, y: 0, w: 12, h: 9 }, unit: 'percentunit',
        targets: [{ refId: 'A', legendFormat: '{{name}}',
          expr: `sum by (name) (rate(container_cpu_cfs_throttled_periods_total{${SUT}}[1m])) / clamp_min(sum by (name) (rate(container_cpu_cfs_periods_total{${SUT}}[1m])), 1)` }] },
      { id: 12, type: 'timeseries', title: 'Memory working set vs limit', gridPos: { x: 0, y: 9, w: 24, h: 9 }, unit: 'bytes',
        targets: [
          { refId: 'A', expr: `max by (name) (container_memory_working_set_bytes{${SUT}})`, legendFormat: '{{name}} used' },
          { refId: 'B', expr: `max by (name) (container_spec_memory_limit_bytes{${SUT}})`, legendFormat: '{{name}} limit' },
        ] },
    ],
  },
  {
    uid: 'dbms-ablation',
    title: 'DBMS / 4 Ablation compare',
    from: 'now-6h',
    refresh: '10s',
    variables: [variable('step', 'mode')],
    panels: [
      { id: 50, type: 'row', title: 'p95 per step', gridPos: { x: 0, y: 0, w: 24, h: 1 } },
      { id: 40, type: 'timeseries', title: 'p95: $step', gridPos: { x: 0, y: 1, w: 6, h: 7 }, unit: 's', min: 0, max: 1,
        description: 'Same axes on every panel (0 to 1 s) for side-by-side reading.', repeat: 'step', maxPerRow: 4,
        targets: [
          { refId: 'A', expr: quantile(0.95, 'le', `${API},mode="$step"`), legendFormat: 'p95' },
          { refId: 'B', expr: '0.1', legendFormat: 'gate 100 ms' },
        ] },
      { id: 51, type: 'row', title: 'Achieved RPS per step', gridPos: { x: 0, y: 8, w: 24, h: 1 } },
      { id: 41, type: 'timeseries', title: 'RPS: $step', gridPos: { x: 0, y: 9, w: 6, h: 6 }, unit: 'reqps', min: 0, max: 1200,
        description: 'Same axes (0 to 1,200 RPS).', repeat: 'step', maxPerRow: 4,
        targets: [{ refId: 'A', expr: `sum(rate(http_request_duration_seconds_count{${API},mode="$step"}[1m]))`, legendFormat: 'rps' }] },
    ],
  },
];

export function dashboardByUid(uid: string | null | undefined): Dashboard | undefined {
  return DASHBOARDS.find(dashboard => dashboard.uid === uid);
}

/** Selected values per variable; empty or containing ALL means every value. */
export type VariableValues = Readonly<Record<string, readonly string[]>>;

const isAll = (values: readonly string[] | undefined) => !values || values.length === 0 || values.includes(ALL);
const regexEscape = (value: string) => value.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
const stringEscape = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

export class InterpolationError extends Error {}

/**
 * Expands `$name` the way Grafana's Prometheus datasource does for multi-value variables, but
 * by context: inside a regex matcher (`=~"`, `!~"`) values are regex-escaped and joined, All is
 * `.*`; inside an exact matcher (`="`, `!="`) exactly one value is allowed and only string-escaped.
 */
export function interpolate(expr: string, variables: readonly Variable[], values: VariableValues): string {
  return expr.replace(/\$(\w+)/g, (token, name: string, offset: number) => {
    if (!variables.some(variable => variable.name === name)) return token;
    const selected = values[name];
    const before = expr.slice(Math.max(0, offset - 3), offset);
    if (before.endsWith('=~"') || before.endsWith('!~"')) {
      if (isAll(selected)) return '.*';
      const escaped = selected!.map(regexEscape);
      return stringEscape(escaped.length === 1 ? escaped[0] : `(${escaped.join('|')})`);
    }
    if (before.endsWith('="')) {
      if (isAll(selected) || selected!.length !== 1) throw new InterpolationError(`$${name} needs exactly one value here.`);
      return stringEscape(selected![0]);
    }
    throw new InterpolationError(`$${name} is only allowed inside a label matcher.`);
  });
}

/** Panel titles use the raw value (`p95: A11`). */
export function interpolateTitle(title: string, values: VariableValues): string {
  return title.replace(/\$(\w+)/g, (token, name: string) => {
    const selected = values[name];
    return isAll(selected) ? token : selected!.join(', ');
  });
}

export interface ResolvedQuery { expr: string; instant: boolean }

/** Looks up one registry target and expands its variables; throws for anything else. */
export function resolveQuery(dashboardUid: string, panelId: number, refId: string, values: VariableValues): ResolvedQuery {
  const dashboard = dashboardByUid(dashboardUid);
  if (!dashboard) throw new InterpolationError('Unknown dashboard.');
  const panel = dashboard.panels.find(candidate => candidate.id === panelId);
  if (!panel || panel.type === 'row') throw new InterpolationError('Unknown panel.');
  const target = panel.targets.find(candidate => candidate.refId === refId);
  if (!target) throw new InterpolationError('Unknown query.');
  return { expr: interpolate(target.expr, dashboard.variables, values), instant: target.instant === true };
}
