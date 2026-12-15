import type { ExplainPlan } from '../../lib/models';

export type ParamsResult = { ok: true; params: unknown[] } | { ok: false; message: string };

const NUMBER_TOKEN = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/**
 * Finds a numeric literal outside strings that JavaScript cannot hold exactly.
 * JSON.parse would silently round it, which would send a different database ID.
 * Call only on text that JSON.parse already accepted.
 */
export function findUnsafeNumber(json: string): string | null {
  for (let index = 0; index < json.length;) {
    const char = json[index];
    if (char === '"') {
      index += 1;
      while (index < json.length && json[index] !== '"') index += json[index] === '\\' ? 2 : 1;
      index += 1;
    } else if (char === '-' || (char >= '0' && char <= '9')) {
      NUMBER_TOKEN.lastIndex = index;
      const match = NUMBER_TOKEN.exec(json);
      if (!match) { index += 1; continue; }
      const value = Number(match[0]);
      if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) return match[0];
      index += match[0].length;
    } else {
      index += 1;
    }
  }
  return null;
}

export function parseExplainParams(text: string): ParamsResult {
  const input = text.trim();
  if (!input) return { ok: false, message: 'Enter the parameters as a JSON array, for example ["1789000000000000030", 50]. Use [] for none.' };
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch (error) {
    return { ok: false, message: `Parameters are not valid JSON: ${error instanceof Error ? error.message : 'syntax error'}.` };
  }
  if (!Array.isArray(value)) {
    return { ok: false, message: 'Parameters must be a JSON array such as ["1789000000000000030", 50], not an object or single value.' };
  }
  const unsafe = findUnsafeNumber(input);
  if (unsafe !== null) {
    return { ok: false, message: `The number ${unsafe} is outside JavaScript's exact integer range and would be rounded. Quote database IDs as strings, for example "1789000000000000030".` };
  }
  return { ok: true, params: value };
}

const QUERY_NAME = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;

export function parseQueryName(value: string): string | null {
  const name = value.trim();
  return QUERY_NAME.test(name) ? name : null;
}

export interface PlanTimings { planningMs: number | null; executionMs: number | null }

/** Reads PostgreSQL's top-level timing fields when they are present; never invents them. */
export function planTimings(plan: ExplainPlan): PlanTimings {
  const first: Record<string, unknown> | undefined = Array.isArray(plan) ? plan[0] : undefined;
  const read = (key: string): number | null => {
    const value = first?.[key];
    return typeof value === 'number' ? value : null;
  };
  return { planningMs: read('Planning Time'), executionMs: read('Execution Time') };
}

export function planIsSynthetic(plan: ExplainPlan): boolean {
  const first: Record<string, unknown> | undefined = Array.isArray(plan) ? plan[0] : undefined;
  return first?.synthetic === true;
}
