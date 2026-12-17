import type { components } from './api-schema';
import type { operations as GatewayOperations } from './gateway-schema';

export type Id = components['schemas']['Id'];
export type Mode = components['schemas']['ApiMode'];
export type User = components['schemas']['User'];
export type Channel = components['schemas']['Channel'];
export type ServerPage = components['schemas']['ServerPage'];
export type Message = components['schemas']['Message'];
export type MessagePage = components['schemas']['MessagePage'];
export type RankedPlayer = components['schemas']['RankedPlayer'];
export type MatchRequest = components['schemas']['MatchRequest'];
export type MatchResult = components['schemas']['MatchResult'];
export type RunRequest = components['schemas']['RunRequest'];
export type RunRecord = components['schemas']['RunRecord'];
export type OperatorSession = GatewayOperations['operatorSession']['responses'][200]['content']['application/json'];
export type Server = ServerPage['servers'][number];
export type ExplainPlan = Record<string, unknown>[];

export interface RunEvent {
  t: number;
  rps: number;
  p95_ms: number;
  error_rate: number;
}

export const MODE_LABELS: Record<Mode, string> = {
  '1': 'Mode 1 · Denormalized baseline',
  '2': 'Mode 2 · Tuned SQL',
  '3': 'Mode 3 · Hybrid (optional)',
  A0: 'A0 · Denormalized baseline',
  A1: 'A1 · Connection pool',
  A1b: 'A1b · Remove seeded bloat',
  A2: 'A2 · B-tree indexes',
  A3: 'A3 · Keyset history',
  A4: 'A4 · Page rank query',
  A5: 'A5 · Trigram search',
  A6: 'A6 · 3NF schema',
  A7: 'A7 · Full-text search',
  A8: 'A8 · Hash partitioning',
  A8b: 'A8b · Server search key',
  A10: 'A10 · Batched writes',
  A11: 'A11 · Rank buckets',
  A12: 'A12 · Redis ranks (optional)',
  A13: 'A13 · Page cache (optional)',
};

export function usesOffset(mode: Mode): boolean {
  return mode === '1' || mode === 'A0' || mode === 'A1' || mode === 'A1b' || mode === 'A2';
}

export function runnerMode(mode: Mode): RunRequest['mode_or_step'] {
  return mode === '1' || mode === '2' || mode === '3' ? `mode${mode}` : mode;
}

export function isId(value: string): boolean {
  return /^[1-9][0-9]{0,18}$/.test(value) && (value.length < 19 || value <= '9223372036854775807');
}
