import { http, HttpResponse } from 'msw';
import { dashboardByUid, resolveQuery } from '../features/monitoring/dashboards';

// Synthetic Prometheus answers for the explicit mock mode only. Shapes follow the Prometheus
// HTTP API; values are smooth waves, not benchmark evidence.

const LABEL_SETS: Record<string, readonly string[]> = {
  route: ['GET /channels/{channelId}/messages', 'POST /channels/{channelId}/messages', 'GET /servers/{serverId}/leaderboard', 'GET /servers/{serverId}/players/{userId}/rank', 'POST /matches'],
  mode: ['1', '2', 'ablation'],
  step: ['A0', 'A11'],
  name: ['dbms-sut-api-1', 'dbms-sut-postgres-1', 'dbms-sut-redis-1'],
  relname: ['messages', 'messages_raw', 'server_members', 'matches'],
  queryid: ['-4120193818329871421', '7766012259120981120', '1290384756019283746', '-883746501928374651'],
};
const LOCK_MODES = ['AccessShareLock', 'RowExclusiveLock', 'RowShareLock'];

/** Label sets an aggregation would return: the cartesian product of its `by (…)` labels. */
function labelSets(expr: string): Record<string, string>[] {
  const by = /\bby \(([^)]*)\)/.exec(expr)?.[1].split(',').map(label => label.trim()).filter(label => label && label !== 'le') ?? [];
  let sets: Record<string, string>[] = [{}];
  for (const label of by) {
    const values = label === 'mode' && expr.includes('pg_locks_count') ? LOCK_MODES : LABEL_SETS[label] ?? ['synthetic'];
    sets = sets.flatMap(set => values.map(value => ({ ...set, [label]: value })));
  }
  return sets;
}

/** A plausible magnitude for the expression, so every panel reads like its real counterpart. */
function base(expr: string): { level: number; wave: number } {
  if (/^\d+(\.\d+)?$/.test(expr)) return { level: Number(expr), wave: 0 };
  if (/^(up|pg_up)\{/.test(expr)) return { level: 1, wave: 0 };
  if (expr.includes('cpu_quota')) return { level: 2.5, wave: 0 };
  if (expr.includes('memory_limit')) return { level: 4 * 1024 ** 3, wave: 0 };
  if (expr.includes('memory_working_set')) return { level: 1.2 * 1024 ** 3, wave: 0.1 };
  if (expr.includes('blks_hit') && expr.includes('blks_read')) return { level: 0.992, wave: 0.004 };
  if (expr.includes('status=~"5..')) return { level: 0.002, wave: 0.8 };
  if (expr.includes('cfs_throttled')) return { level: 0.04, wave: 0.6 };
  if (expr.includes('histogram_quantile')) return { level: expr.includes('0.99') ? 0.09 : expr.includes('0.5,') ? 0.018 : 0.045, wave: 0.3 };
  if (expr.includes('http_request_duration_seconds_count')) return { level: expr.includes('by (route)') ? 160 : 800, wave: 0.25 };
  if (expr.includes('container_cpu_usage')) return { level: 1.4, wave: 0.3 };
  if (expr.includes('numbackends')) return { level: 24, wave: 0.1 };
  if (expr.includes('xact_rollback')) return { level: 3, wave: 0.5 };
  if (expr.includes('xact_commit')) return { level: 650, wave: 0.25 };
  if (expr.includes('temp_bytes')) return { level: 2048, wave: 0.9 };
  if (expr.includes('deadlocks')) return { level: 0, wave: 0 };
  if (expr.includes('pg_locks_count')) return { level: 12, wave: 0.4 };
  if (expr.includes('n_dead_tup')) return { level: 18000, wave: 0.2 };
  if (expr.includes('autovacuum_count')) return { level: 1, wave: 1 };
  if (expr.includes('pg_stat_statements')) return { level: 42, wave: 0.5 };
  return { level: 1, wave: 0.2 };
}

function value(expr: string, time: number, index: number): string {
  const { level, wave } = base(expr);
  const factor = 1 + wave * Math.sin(time / 90 + index * 1.7) * (index % 2 ? 0.7 : 1);
  return String(Number((level * factor * (1 + index * 0.15)).toPrecision(6)));
}

const failure = (status: number, error: string) => HttpResponse.json({ status: 'error', error }, { status });

export function createMonitoringHandlers() {
  return [
    http.get('/monitoring/query', ({ request }) => {
      const params = new URL(request.url).searchParams;
      const values: Record<string, string[]> = {};
      for (const [key, selected] of params) if (key.startsWith('var-')) (values[key.slice(4)] ??= []).push(selected);
      let resolved;
      try {
        resolved = resolveQuery(params.get('dashboard') ?? '', Number(params.get('panel')), params.get('ref') ?? '', values);
      } catch (error) {
        return failure(400, error instanceof Error ? error.message : 'Invalid monitoring query.');
      }
      const start = Number(params.get('start'));
      const end = Number(params.get('end'));
      const step = Number(params.get('step')) || 15;
      const sets = /^\d/.test(resolved.expr) ? [{}] : labelSets(resolved.expr);
      if (resolved.instant) {
        return HttpResponse.json({ status: 'success', data: { resultType: 'vector', result: sets.map((metric, index) => ({ metric, value: [end, value(resolved.expr, end, index)] })) } });
      }
      const times: number[] = [];
      for (let time = Math.ceil(start / step) * step; time <= end; time += step) times.push(time);
      return HttpResponse.json({ status: 'success', data: { resultType: 'matrix', result: sets.map((metric, index) => ({
        metric, values: times.map(time => [time, value(resolved.expr, time, index)]),
      })) } });
    }),
    http.get('/monitoring/labels/:variable', ({ request, params }) => {
      const dashboard = dashboardByUid(new URL(request.url).searchParams.get('dashboard'));
      const variable = dashboard?.variables.find(candidate => candidate.name === params.variable);
      if (!variable) return failure(404, 'Unknown dashboard variable.');
      return HttpResponse.json({ status: 'success', data: LABEL_SETS[variable.labelName] ?? [] });
    }),
  ];
}
