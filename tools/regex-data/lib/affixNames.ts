// A magic name line is "<prefix> <base> <suffix>": anchors and spaces must respect where each affix sits.
import { escapeLiteral, Pool } from './solve';

export interface AffixName {
  name: string;
  prefix: boolean;
}

export interface NameFragment {
  regex: string;
  // False when another line shares the name, so the anchored whole name is the best there is.
  exact: boolean;
}

export interface NameSolve {
  best(name: string): NameFragment;
  // The shorter of one fragment for exactly these names and their best fragments joined with `|`.
  group(names: string[]): NameFragment;
}

interface Candidate {
  body: string;
  head: boolean;
  tail: boolean;
  regex: string;
  rank: number;
  spaces: number;
}

function ends(words: string[]): Set<string> {
  const out = new Set<string>();
  for (const w of words) for (let i = 0; i <= w.length; i++) out.add(w.slice(i));
  return out;
}

function starts(words: string[]): Set<string> {
  const out = new Set<string>();
  for (const w of words) for (let i = 0; i <= w.length; i++) out.add(w.slice(0, i));
  return out;
}

export function solveAffixNames(affixes: AffixName[], bases: string[], foreign: string[], maxLength = 16): NameSolve {
  const prefixOf = new Map<string, Set<boolean>>();
  for (const a of affixes) {
    const n = a.name.trim().toLowerCase();
    if (!n) continue;
    if (!prefixOf.has(n)) prefixOf.set(n, new Set());
    prefixOf.get(n)!.add(a.prefix);
  }
  const names = [...prefixOf.keys()];
  const index = new Map(names.map((n, i) => [n, i]));
  const baseNames = bases.map((b) => b.toLowerCase());
  const pool = new Pool(
    names.map((n) => ({ key: n, lines: [n] })),
    [...new Set([...foreign, ...baseNames])].filter((l) => !index.has(l)),
  );

  const prefixes = names.filter((n) => prefixOf.get(n)!.has(true));
  const suffixes = names.filter((n) => prefixOf.get(n)!.has(false));
  const prefixEnds = ends(prefixes);
  const baseStarts = starts(baseNames);
  const baseEnds = ends(baseNames);
  const suffixStarts = starts(suffixes);
  const straddles = (body: string) => {
    for (let k = body.indexOf(' '); k !== -1; k = body.indexOf(' ', k + 1)) {
      const before = body.slice(0, k);
      const after = body.slice(k + 1);
      if ((prefixEnds.has(before) && baseStarts.has(after)) || (baseEnds.has(before) && suffixStarts.has(after))) return true;
    }
    return false;
  };

  const candidates = (name: string): Candidate[] => {
    const kinds = prefixOf.get(name)!;
    const out: Candidate[] = [];
    for (let start = 0; start < name.length; start++) {
      for (let end = start + 1; end <= name.length; end++) {
        const body = name.slice(start, end);
        if (!body.trim()) continue;
        const literal = escapeLiteral(body);
        if (literal.length > maxLength) break;
        const spaces = body.split(' ').length - 1;
        const padded = body.startsWith(' ') || body.endsWith(' ') ? 1 : 0;
        const add = (head: boolean, tail: boolean) => {
          const regex = `${head ? '^' : ''}${literal}${tail ? '$' : ''}`;
          out.push({ body, head, tail, regex, rank: regex.length + padded, spaces });
        };
        add(false, false);
        if (start === 0 && kinds.size === 1 && kinds.has(true)) add(true, false);
        if (end === name.length && kinds.size === 1 && kinds.has(false)) add(false, true);
      }
    }
    return out.sort((a, b) => a.rank - b.rank || a.spaces - b.spaces || a.regex.localeCompare(b.regex));
  };

  const hits = (c: Candidate): string[] | null => {
    if (straddles(c.body)) return null;
    const m = pool.matches(c);
    return m.foreign ? null : m.keys;
  };

  const cache = new Map<string, NameFragment>();
  const best = (raw: string): NameFragment => {
    const name = raw.trim().toLowerCase();
    const cached = cache.get(name);
    if (cached) return cached;
    let found: NameFragment | null = null;
    for (const c of index.has(name) ? candidates(name) : []) {
      const keys = hits(c);
      if (keys && keys.length === 1 && keys[0] === name) {
        found = { regex: c.regex, exact: true };
        break;
      }
    }
    if (!found) {
      const kinds = prefixOf.get(name);
      const literal = escapeLiteral(name);
      found = { regex: kinds?.size === 1 ? (kinds.has(true) ? `^${literal}` : `${literal}$`) : literal, exact: false };
    }
    cache.set(name, found);
    return found;
  };

  const group = (raw: string[]): NameFragment => {
    const set = [...new Set(raw.map((n) => n.trim().toLowerCase()))].sort();
    const parts = set.map(best);
    const joined: NameFragment = { regex: [...new Set(parts.map((p) => p.regex))].join('|'), exact: parts.every((p) => p.exact) };
    if (set.length === 1) return joined;
    const want = set.join('\n');
    let single: Candidate | null = null;
    for (const name of set) {
      for (const c of candidates(name)) {
        if (single && c.rank >= single.rank) break;
        const keys = hits(c);
        if (keys && [...keys].sort().join('\n') === want) single = c;
      }
    }
    return single && (single.regex.length <= joined.regex.length || !joined.exact) ? { regex: single.regex, exact: true } : joined;
  };

  return { best, group };
}
