import { describe, expect, it } from 'vitest';
import { drawLineup, drawWinner, ORDER_STEPS, rouletteCandidate, ROULETTE_STEPS, shuffled, TOTAL_STEPS } from './matchPlay';

const ids = Array.from({ length: 14 }, (_, index) => (1789000000000000011n + BigInt(index)).toString());

function sequence(...values: number[]) {
  let next = 0;
  return () => values[next++ % values.length];
}

describe('cosmetic match draw', () => {
  it('draws ten distinct members split five and five, from any random source', () => {
    for (const random of [() => 0, () => 0.999, sequence(0.1, 0.9, 0.4, 0.7)]) {
      const lineup = drawLineup(ids, random);
      expect(Object.keys(lineup)).toHaveLength(10);
      expect(Object.keys(lineup).every(id => ids.includes(id))).toBe(true);
      expect(Object.values(lineup).filter(team => team === 1)).toHaveLength(5);
      expect(Object.values(lineup).filter(team => team === 2)).toHaveLength(5);
    }
  });

  it('keeps every member when shuffling and never mutates its input', () => {
    const input = [...ids];
    expect([...shuffled(input, sequence(0.3, 0.8, 0.5))].sort()).toEqual([...ids].sort());
    expect(input).toEqual(ids);
  });

  it('picks each winner from the lower and upper half of the random range', () => {
    expect(drawWinner(() => 0.1)).toBe(1);
    expect(drawWinner(() => 0.9)).toBe(2);
  });

  it('spins the roulette only after the order is called and always lands on the winner', () => {
    for (const winner of [1, 2] as const) {
      expect(rouletteCandidate(winner, ORDER_STEPS)).toBeNull();
      expect(rouletteCandidate(winner, TOTAL_STEPS)).toBe(winner);
      const spins = Array.from({ length: ROULETTE_STEPS }, (_, index) => rouletteCandidate(winner, ORDER_STEPS + index + 1));
      expect(new Set(spins)).toEqual(new Set([1, 2]));
    }
  });
});
