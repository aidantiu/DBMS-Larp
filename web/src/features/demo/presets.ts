// The load tests the /demo page can start (#58, #64): Before (A0), each ablation step, and After
// (A11). The browser names a mode; the demo server (server/demoRunner.ts, and gateway/demo.go on
// the public site, which copies these bodies) sends exactly this body to the runner, so a click
// can start nothing else. No DOM or Node APIs: both sides import this module.

/** Before / After: the two modes with a Host A snapshot the dev server can restore first. */
export type SwitchMode = '1' | '2';
/** Ablation steps between them. They only set the request step (X-DB-Mode); nothing is restored. */
export type DemoStep = 'A1' | 'A1b' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6' | 'A7' | 'A8' | 'A8b' | 'A10';
/** Chat rush: a show run that floods the watched channel with chat; not benchmark evidence. */
export type DemoMode = SwitchMode | DemoStep | 'rush';

export type DemoSnapshot = 'baseline' | 'prepared-A11';

export interface DemoPreset {
  mode: DemoMode;
  label: string;
  /** Host A snapshot (loadtest/demo-snapshots.sh) the dev server restores before the run (#64); null for steps. */
  snapshot: DemoSnapshot | null;
  request: { preset: 'mixed-traffic' | 'chat-rush'; mode_or_step: string; rate_ladder: number[]; duration: string };
  /** What one rung's rate counts; requests unless set. */
  unit?: string;
}

// Steps up to A3 still use the baseline query shapes, so they get Mode 1's low ladder.
const LOW_LADDER = [25, 50, 100, 200];
const HIGH_LADDER = [100, 200, 400, 600, 800, 1000];

function step(mode: DemoStep, change: string, ladder: number[]): DemoPreset {
  return { mode, label: `${mode} · ${change}`, snapshot: null, request: { preset: 'mixed-traffic', mode_or_step: mode, rate_ladder: ladder, duration: '30s' } };
}

export const SWITCH_PRESETS: Readonly<Record<SwitchMode, DemoPreset & { snapshot: DemoSnapshot }>> = {
  '1': {
    // Mode 1 is expected to break early, so its ladder stops at 200 RPS.
    mode: '1', label: 'A0 · Before optimization (Mode 1, bloated)', snapshot: 'baseline',
    request: { preset: 'mixed-traffic', mode_or_step: 'mode1', rate_ladder: LOW_LADDER, duration: '30s' },
  },
  '2': {
    mode: '2', label: 'A11 · After optimization (Mode 2)', snapshot: 'prepared-A11',
    request: { preset: 'mixed-traffic', mode_or_step: 'mode2', rate_ladder: HIGH_LADDER, duration: '30s' },
  },
};

export const DEMO_PRESETS: Readonly<Record<DemoMode, DemoPreset>> = {
  ...SWITCH_PRESETS,
  A1: step('A1', 'Connection pool', LOW_LADDER),
  A1b: step('A1b', 'VACUUM FULL, autovacuum on', LOW_LADDER),
  A2: step('A2', 'B-tree indexes', LOW_LADDER),
  A3: step('A3', 'Keyset pagination', LOW_LADDER),
  A4: step('A4', 'Window-query ranks', HIGH_LADDER),
  A5: step('A5', 'pg_trgm search index', HIGH_LADDER),
  A6: step('A6', '3NF + covering indexes', HIGH_LADDER),
  A7: step('A7', 'Full-text search', HIGH_LADDER),
  A8: step('A8', 'Hash-partitioned messages', HIGH_LADDER),
  A8b: step('A8b', 'server_id on messages', HIGH_LADDER),
  A10: step('A10', 'Batched COPY writes', HIGH_LADDER),
  rush: {
    mode: 'rush', label: 'Chat rush · show run, not evidence', snapshot: null, unit: 'msg/s',
    request: { preset: 'chat-rush', mode_or_step: 'mode2', rate_ladder: [50, 100, 200], duration: '30s' },
  },
};

/** Dropdown order: A0 first, A11, then the show run. */
export const DEMO_ORDER: readonly DemoMode[] = ['1', 'A1', 'A1b', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A8b', 'A10', '2', 'rush'];

/** Discarded warm-up after a restore: 30 s at a quarter of the first rung, as run-step.sh does (60 s there). */
export function warmUpRequest(preset: DemoPreset): DemoPreset['request'] {
  return { ...preset.request, rate_ladder: [Math.max(1, Math.floor(preset.request.rate_ladder[0] / 4))], duration: '30s' };
}

/** Server-side Before / After switch progress (server/hostSwitch.ts). */
export type SwitchPhase = 'idle' | 'restoring' | 'warming' | 'starting' | 'started' | 'failed';

export interface SwitchState {
  phase: SwitchPhase;
  mode: SwitchMode | null;
  snapshot: string | null;
  /** When the current phase began (ISO). */
  since: string | null;
  run_id: string | null;
  /** Last line the restore printed, e.g. a Tailscale SSH check URL to approve. */
  detail: string | null;
  error: string | null;
}

export function isDemoMode(value: unknown): value is DemoMode {
  return typeof value === 'string' && Object.hasOwn(DEMO_PRESETS, value);
}

export function isSwitchMode(value: DemoMode): value is SwitchMode {
  return value === '1' || value === '2';
}

/**
 * ADR-0030 gate for mixed traffic: server-side p95 under 200 ms at 1,000 RPS with under 1% errors.
 * The live rung verdict reads p95; p99 under 400 ms is judged by loadtest/gate-report.mjs.
 */
export const GATE = { p95Seconds: 0.2, rps: 1000, errorRate: 0.01 } as const;

/** Host A as provisioned (infra/azure, infra/host-a/docker-compose.sut.yml). */
export const HOST_A_SPEC = 'Azure Standard_D4as_v5 · 4 vCPU · Postgres 2.5 CPU / 512 MiB · go-api 1 CPU / 256 MiB';
