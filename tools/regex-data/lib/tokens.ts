// The {id, regex, rawText, generalizedText, options} token lists the app's
// waystone, tablet and map pickers read, built from mod families.
import type { Family } from './families';
import { stableId } from './hash';
import { solveLines, type LineSolve } from './lines';
import type { SolveOptions } from './solve';
import { generalizedText } from './text';

export interface Token<O> {
  id: number;
  regex: string;
  rawText: string;
  generalizedText: string;
  options: O;
}

export interface TokenSet<O> {
  tokens: Token<O>[];
  unsolved: string[];
}

export function solveFamilies<O>(
  families: Family[],
  foreign: string[],
  options: (f: Family) => O,
  opts: SolveOptions & { separator?: string } = {},
): TokenSet<O> & { lines: LineSolve } {
  const lines = solveLines(families, foreign, opts);
  const tokens: Token<O>[] = [];
  const unsolved: string[] = [];
  for (const f of families) {
    const pick = lines.pick(f);
    if (!pick || pick.loose) {
      unsolved.push(f.text.join(' / '));
      continue;
    }
    tokens.push({
      id: stableId(f.key),
      regex: pick.fragment.regex,
      rawText: f.text.join(opts.separator ?? '\n'),
      generalizedText: generalizedText(f.text),
      options: options(f),
    });
  }
  tokens.sort((a, b) => a.id - b.id);
  return { tokens, unsolved, lines };
}
