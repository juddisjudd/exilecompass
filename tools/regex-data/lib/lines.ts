// Solving per distinct line rather than per family: the stash search matches
// one line at a time, so a family printing the same line as another (a pure
// "+# to maximum life" and a hybrid that has it too) is found by the same
// fragment, and that is no collision. A family is found through its cheapest
// line no other family prints, else through a shared one.
import type { Family } from './families';
import { Pool, type Fragment, type SolveOptions } from './solve';
import { numberSlots } from './text';

export interface LinePick {
  // Index into the family's lines; `fragment.line` is the same index.
  line: number;
  fragment: Fragment;
  // No other family prints this line.
  exclusive: boolean;
  // The fragment also matches other lines; the best there was.
  loose: boolean;
  // `${line}:${n}` for each `#` on the picked line whose rolls can be fractional.
  decimals: Set<string>;
}

export interface LineSolve {
  // Targets are the distinct lines, keyed by the line itself.
  pool: Pool<string>;
  // Family keys printing each line.
  owners: Map<string, Set<string>>;
  pick(f: Family): LinePick | null;
}

function isFractional(n: number): boolean {
  return Math.round(n) !== n;
}

export function solveLines(families: Family[], foreign: string[], opts: SolveOptions): LineSolve {
  const index = new Map<string, number>();
  const targets: { key: string; lines: string[]; decimals: Set<string> }[] = [];
  const owners = new Map<string, Set<string>>();
  for (const f of families) {
    f.lines.forEach((line, li) => {
      let ti = index.get(line);
      if (ti === undefined) {
        ti = targets.length;
        index.set(line, ti);
        targets.push({ key: line, lines: [line], decimals: new Set() });
        owners.set(line, new Set());
      }
      owners.get(line)!.add(f.key);
      const decimals = targets[ti].decimals;
      numberSlots(f.text[li]).forEach(([a, b], n) => {
        if (isFractional(a) || isFractional(b)) decimals.add(`0:${n}`);
      });
    });
  }

  const pool = new Pool(targets, [...new Set(foreign)].filter((l) => !index.has(l)));
  const solved = targets.map((_, i) => {
    const exact = pool.solve(i, opts);
    return exact ? { frag: exact, loose: false } : { frag: pool.solveLoose(i, opts), loose: true };
  });

  // Own exact lines first, then shared exact ones, then loose ones.
  const grade = (p: Pick<LinePick, 'exclusive' | 'loose'>) => (p.exclusive ? 0 : p.loose ? 2 : 1);
  const pick = (f: Family): LinePick | null => {
    let best: LinePick | null = null;
    f.lines.forEach((line, li) => {
      const ti = index.get(line)!;
      const s = solved[ti];
      if (!s.frag) return;
      const p = { exclusive: owners.get(line)!.size === 1 && !s.loose, loose: s.loose };
      if (best && (grade(p) > grade(best) || (grade(p) === grade(best) && s.frag.cost >= best.fragment.cost))) return;
      const decimals = new Set([...targets[ti].decimals].map((d) => `${li}:${d.slice(2)}`));
      best = { line: li, fragment: { ...s.frag, line: li }, ...p, decimals };
    });
    return best;
  };

  return { pool, owners, pick };
}
