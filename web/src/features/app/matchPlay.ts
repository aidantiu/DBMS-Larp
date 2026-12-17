import type { Id } from '../../lib/models';
import { TEAM_SIZE, type Team } from './matchAttempts';

/** Source of randomness; injected so the cosmetic draw is testable. Only the local demo ever uses it. */
export type Random = () => number;

/** One presentation step. Longer than the 200 ms tween so each step settles before the next. */
export const STEP_MS = 240;
export const ORDER_STEPS = TEAM_SIZE * 2;
export const ROULETTE_STEPS = 6;
/** Presentation progress only; it says nothing about the server. */
export const TOTAL_STEPS = ORDER_STEPS + ROULETTE_STEPS;

/** Fisher-Yates over a copy. */
export function shuffled<T>(items: readonly T[], random: Random): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

/** Ten random distinct members, the first five on Team 1 and the rest on Team 2. */
export function drawLineup(ids: readonly Id[], random: Random): Record<Id, Team> {
  return Object.fromEntries(shuffled(ids, random).slice(0, TEAM_SIZE * 2).map((id, index) => [id, index < TEAM_SIZE ? 1 : 2 as Team]));
}

export function drawWinner(random: Random): Team {
  return random() < 0.5 ? 1 : 2;
}

/** The team the cosmetic roulette highlights after `step` steps; always lands on `winner`. */
export function rouletteCandidate(winner: Team, step: number): Team | null {
  const spin = step - ORDER_STEPS;
  if (spin <= 0) return null;
  const landed = (ROULETTE_STEPS - Math.min(spin, ROULETTE_STEPS)) % 2 === 0;
  return landed ? winner : winner === 1 ? 2 : 1;
}
