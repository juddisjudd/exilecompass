// Mod text as the client draws it, and the normalized form the solver matches on.

const RANGE = /\(([+-]?\d+(?:\.\d+)?)[-—–]([+-]?\d+(?:\.\d+)?)\)/g;
const NUMBER = /\d+(?:\.\d+)?/g;

export function stripMarkup(text: string): string {
  return text.replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2').replace(/\[([^\]]+)\]/g, '$1');
}

export function displayLines(text: string | null | undefined): string[] {
  if (!text) return [];
  return stripMarkup(text)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
}

// Lowercase with every number or (min-max) range collapsed to `#`, since the
// stash search is case-insensitive and a roll can be any value in its range.
export function normalize(line: string): string {
  return line.toLowerCase().replace(RANGE, '#').replace(NUMBER, '#');
}

export type Slot = [number, number];

export function numberSlots(line: string): Slot[] {
  const slots: Slot[] = [];
  const re = /\(([+-]?\d+(?:\.\d+)?)[-—–]([+-]?\d+(?:\.\d+)?)\)|(\d+(?:\.\d+)?)/g;
  for (const m of line.matchAll(re)) {
    if (m[3] !== undefined) slots.push([Number(m[3]), Number(m[3])]);
    else slots.push([Number(m[1]), Number(m[2])]);
  }
  return slots;
}

function fmt(n: number): string {
  return String(Math.round(n * 100) / 100);
}

// Re-prints a line with each number slot replaced, keeping the game's own
// orientation: a range printed high-to-low stays high-to-low.
export function withSlots(line: string, slots: Slot[]): string {
  let i = 0;
  const re = /\(([+-]?\d+(?:\.\d+)?)[-—–]([+-]?\d+(?:\.\d+)?)\)|(\d+(?:\.\d+)?)/g;
  return line.replace(re, (whole) => {
    const slot = slots[i++];
    if (!slot) return whole;
    const [a, b] = slot;
    return a === b ? fmt(a) : `(${fmt(a)}-${fmt(b)})`;
  });
}

export function mergeSlots(all: Slot[][]): Slot[] {
  const out: Slot[] = [];
  for (const slots of all) {
    slots.forEach(([a, b], i) => {
      const cur = out[i];
      if (!cur) {
        out[i] = [a, b];
        return;
      }
      const descending = cur[0] > cur[1];
      const lo = Math.min(cur[0], cur[1], a, b);
      const hi = Math.max(cur[0], cur[1], a, b);
      out[i] = descending ? [hi, lo] : [lo, hi];
    });
  }
  return out;
}

export function generalizedText(lines: string[]): string {
  return lines.map((l) => `^${normalize(l)}$`).join('|');
}
