// The "DBMS / Host A" Grafana dashboard (uid dbms-host-a, platform-gitops
// components/kube-prometheus-stack/manifests/grafana-dbms-host-a-dashboard-configmap.yaml),
// rebuilt as data with the same panels, layout and PromQL. dashboards.json is the single
// registry: the browser renders it, and the Vite monitoring proxy (through this module) and the
// operator gateway (gateway/monitoring.go, reading the same file) run only its queries, so
// neither is an open Prometheus proxy. No DOM or Node APIs: browser and server import this module.

import registry from './dashboards.json' with { type: 'json' };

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

// JSON imports widen string literals; the gateway validates the same file's structure at startup.
export const DASHBOARDS = registry as readonly Dashboard[];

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
