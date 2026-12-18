import { describe, expect, it } from 'vitest';
import { ALL, DASHBOARDS, interpolate } from './dashboards';

const api = DASHBOARDS.find(dashboard => dashboard.uid === 'dbms-api')!;

describe('dashboard variables', () => {
  it('expands All to .* and several values to an escaped alternation, like Grafana', () => {
    const expr = 'x{mode=~"$mode",route=~"$route"}';
    expect(interpolate(expr, api.variables, { mode: [ALL], route: [] })).toBe('x{mode=~".*",route=~".*"}');
    expect(interpolate(expr, api.variables, { mode: ['A0', 'A11'], route: ['GET /servers/{id}/leaderboard'] }))
      .toBe('x{mode=~"(A0|A11)",route=~"GET /servers/\\\\{id\\\\}/leaderboard"}');
  });
});
