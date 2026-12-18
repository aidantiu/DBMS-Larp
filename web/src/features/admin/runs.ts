import { MODE_LABELS, type Mode, type RunEvent } from '../../lib/models';
import { parseDurationMs, parseRateLadder } from '../../lib/validation';

export type PresetId = 'mixed-traffic' | 'chat-flood' | 'thundering-herd' | 'match-burst';

export interface Preset {
  id: PresetId;
  label: string;
  /** Unit of one rung of the ladder. Match Burst steps are matches started per second. */
  unit: 'RPS' | 'matches/s';
  defaultLadder: string;
  /** Current ADR-0025 default constant name and its value in `unit`. */
  adrConstant: string;
  adrRate: number;
  target: string;
}

// ADR-0025 "Actual" column. These are defaults for the form, not measured results.
export const PRESETS: readonly Preset[] = [
  { id: 'mixed-traffic', label: 'Mixed traffic', unit: 'RPS', defaultLadder: '100, 200, 400, 800, 1000, 1500', adrConstant: 'MixedTraffic1000', adrRate: 1000, target: 'Gate: server p95 < 200 ms, p99 < 400 ms, errors < 1% (ADR-0030). Client latency is reported.' },
  { id: 'chat-flood', label: 'Chat flood', unit: 'RPS', defaultLadder: '100, 250, 500, 750, 1000', adrConstant: 'ChatFlood1000', adrRate: 1000, target: 'Target: p95 < 200 ms, p99 < 400 ms, every acknowledged write committed.' },
  { id: 'thundering-herd', label: 'Thundering herd', unit: 'RPS', defaultLadder: '300, 600, 900, 1200, 1500', adrConstant: 'Herd1500', adrRate: 1500, target: 'Target: p95 < 200 ms, p99 < 400 ms in Mode 3; Mode 2 is reported.' },
  { id: 'match-burst', label: 'Match burst', unit: 'matches/s', defaultLadder: '25, 50, 100, 150, 200', adrConstant: 'MatchBurst200', adrRate: 200, target: 'Target: p95 < 250 ms, zero deadlocks. Each rung is matches started per second.' },
];

export function presetById(id: string): Preset | undefined {
  return PRESETS.find(preset => preset.id === id);
}

export interface RunFormInput { ladder: string; hold: string }
export interface RunFormErrors { ladder?: string; hold?: string }

export function validateRunForm(input: RunFormInput): { errors: RunFormErrors; ladder: number[] | null; hold: string | null } {
  const ladder = parseRateLadder(input.ladder);
  const hold = parseDurationMs(input.hold) === null ? null : input.hold.trim();
  const errors: RunFormErrors = {};
  if (ladder === null) errors.ladder = 'Enter whole rates from 1 to 1500 separated by commas, for example 100, 200, 400.';
  if (hold === null) errors.hold = 'Enter a positive hold per step using ms, s, m or h, for example 60s or 5m.';
  return { errors, ladder, hold };
}

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

export function parseRunId(value: string): string | null {
  const id = value.trim();
  return RUN_ID.test(id) ? id : null;
}

/** Reads the active run ID from a 409 body without trusting its shape. */
export function activeRunIdFromBody(body: unknown): string | null {
  if (!body || typeof body !== 'object' || !('id' in body) || typeof body.id !== 'string') return null;
  return parseRunId(body.id);
}

/** The run's own request mode: runner aliases mode1/2/3 map back to the numbered API modes. */
export function runModeLabel(modeOrStep: string | undefined): string {
  if (!modeOrStep) return 'Mode not read yet';
  const alias = /^mode([123])$/.exec(modeOrStep);
  const key = alias ? alias[1] : modeOrStep;
  return key in MODE_LABELS ? MODE_LABELS[key as Mode] : modeOrStep;
}

export function formatRps(event: RunEvent): string {
  return event.rps.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

export function formatP95(event: RunEvent): string {
  return `${event.p95_ms.toFixed(1)} ms`;
}

export function formatErrorRate(event: RunEvent): string {
  return `${(event.error_rate * 100).toFixed(1)}%`;
}

export function isSyntheticSummary(summary: unknown): boolean {
  return !!summary && typeof summary === 'object' && 'synthetic' in summary && summary.synthetic === true;
}
