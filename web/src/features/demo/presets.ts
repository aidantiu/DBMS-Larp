// The two rehearsed load tests the /demo page can start (#58, #64). The browser names a mode;
// the demo server (server/demoRunner.ts) sends exactly this body to the runner, so a click can
// start nothing else. No DOM or Node APIs: both sides import this module.

export type DemoMode = '1' | '2';

export interface DemoPreset {
  mode: DemoMode;
  label: string;
  /** What the database is on Host A during this run. */
  database: string;
  request: { preset: 'mixed-traffic'; mode_or_step: 'mode1' | 'mode2'; rate_ladder: number[]; duration: string };
  holdSeconds: number;
}

export const DEMO_PRESETS: Readonly<Record<DemoMode, DemoPreset>> = {
  '2': {
    mode: '2', label: 'Mode 2 · optimized (A11)', database: 'Normalized tables, indexes, FTS, partitions, rank buckets, connection pool',
    request: { preset: 'mixed-traffic', mode_or_step: 'mode2', rate_ladder: [100, 200, 400, 600, 800, 1000], duration: '60s' },
    holdSeconds: 60,
  },
  '1': {
    // Mode 1 is expected to break early, so its ladder stops at 200 RPS.
    mode: '1', label: 'Mode 1 · baseline (A0)', database: 'Raw denormalized tables with seeded dead tuples, no indexes, connection per request',
    request: { preset: 'mixed-traffic', mode_or_step: 'mode1', rate_ladder: [25, 50, 100, 200], duration: '60s' },
    holdSeconds: 60,
  },
};

export function isDemoMode(value: unknown): value is DemoMode {
  return value === '1' || value === '2';
}

/**
 * ADR-0030 gate for mixed traffic: server-side p95 under 200 ms at 1,000 RPS with under 1% errors.
 * The live rung verdict reads p95; p99 under 400 ms is judged by loadtest/gate-report.mjs.
 */
export const GATE = { p95Seconds: 0.2, rps: 1000, errorRate: 0.01 } as const;

/** Host A as provisioned (infra/azure, infra/host-a/docker-compose.sut.yml). */
export const HOST_A_SPEC = 'Azure Standard_D4as_v5 · 4 vCPU · Postgres 2.5 CPU / 512 MiB · go-api 1 CPU / 256 MiB';
