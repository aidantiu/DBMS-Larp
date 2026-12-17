// The UI accepts human-readable positive holds in ms/s/m/h; the runner may
// additionally support finer Go duration units. These are not database IDs.
export function parseDurationMs(value: string): number | null {
  const input = value.trim();
  const tokens = /(\d+(?:\.\d+)?)(ms|s|m|h)/g;
  const units: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };
  let end = 0;
  let total = 0;
  for (const match of input.matchAll(tokens)) {
    if (match.index !== end) return null;
    total += Number(match[1]) * units[match[2]];
    end = match.index + match[0].length;
  }
  return end === input.length && Number.isFinite(total) && total > 0 ? total : null;
}

export function parseRateLadder(value: string): number[] | null {
  const parts = value.split(',').map(part => part.trim());
  if (!parts.length || parts.some(part => !/^\d+$/.test(part))) return null;
  const rates = parts.map(Number);
  return rates.every(rate => Number.isInteger(rate) && rate >= 1 && rate <= 1500) ? rates : null;
}
