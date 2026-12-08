// Shortest stash-search fragment for each target: a piece of one of its
// (normalized) lines that no line of any other target, and no foreign line,
// contains. The search is case-insensitive and line-local, so `^`/`$` anchor
// to a line and a fragment can never span two lines.

export interface Target<K = string | number> {
  key: K;
  lines: string[];
  // `${line}:${n}` for each `#` (n-th on its line) whose rolls can be
  // fractional: inside a fragment those need `[\d.]+`, not `\d+`.
  decimals?: Set<string>;
}

export interface Fragment {
  regex: string;
  line: number;
  start: number;
  end: number;
  cost: number;
  // Other targets this fragment also matches; only a loose solve has any.
  collisions?: (string | number)[];
}

export interface SolveOptions {
  maxLength?: number;
  // Lets a fragment open with the number before it (`\d+ fire damage$`).
  number?: boolean;
  // Lets a fragment run across numbers (`^\+\d+% to all`).
  innerNumbers?: boolean;
  // Tries fragments that sit after the line's first number before any other,
  // so the app can put a minimum-value regex in front (`2[5-9].*frag`).
  afterNumber?: boolean;
}

const SPECIAL = new Set(['\\', '^', '$', '.', '|', '?', '*', '+', '(', ')', '[', ']', '{', '}']);

export function escapeLiteral(s: string): string {
  let out = '';
  for (const c of s) out += SPECIAL.has(c) ? `\\${c}` : c;
  return out;
}

interface Candidate {
  body: string;
  head: boolean;
  tail: boolean;
  line: number;
  start: number;
  end: number;
  regex: string;
  cost: number;
  afterNumber: boolean;
  spaces: number;
}

function hashOrdinals(line: string): number[] {
  const ords: number[] = [];
  let n = 0;
  for (let i = 0; i < line.length; i++) ords.push(line[i] === '#' ? n++ : -1);
  return ords;
}

function renderBody(line: string, li: number, start: number, end: number, decimals: Set<string> | undefined, ords: number[]): string {
  let out = '';
  let pending = '';
  for (let i = start; i < end; i++) {
    if (line[i] !== '#') {
      pending += line[i];
      continue;
    }
    out += escapeLiteral(pending);
    pending = '';
    out += i > start && decimals?.has(`${li}:${ords[i]}`) ? '[\\d.]+' : '\\d+';
  }
  return out + escapeLiteral(pending);
}

// Unchecked whether the game's case-insensitive search folds accented letters.
const ASCII = /^[\x20-\x7e]$/;

function candidates(target: Target<unknown>, opts: SolveOptions): Candidate[] {
  const maxLength = opts.maxLength ?? 24;
  const out: Candidate[] = [];
  target.lines.forEach((line, li) => {
    const firstNumber = line.indexOf('#');
    const ords = hashOrdinals(line);
    for (let start = 0; start < line.length; start++) {
      if (line[start] === '!' || line[start] === '"' || !ASCII.test(line[start])) continue;
      if (line[start] === '#' && !opts.number && !opts.innerNumbers) continue;
      for (let end = start + 1; end <= line.length; end++) {
        const body = line.slice(start, end);
        if (line[end - 1] === '"' || !ASCII.test(line[end - 1])) break;
        if (!opts.innerNumbers && body.indexOf('#', 1) !== -1) break;
        if (body === '#') continue;
        if (line[end - 1] === '#' && end - start > 1) continue;
        const regex = renderBody(line, li, start, end, target.decimals, ords);
        if (regex.length > maxLength) break;
        const spaces = body.split(' ').length - 1;
        const after = firstNumber !== -1 && start > firstNumber;
        for (const head of start === 0 ? [false, true] : [false]) {
          for (const tail of end === line.length ? [false, true] : [false]) {
            const full = `${head ? '^' : ''}${regex}${tail ? '$' : ''}`;
            out.push({ body, head, tail, line: li, start, end, regex: full, cost: full.length, afterNumber: after, spaces });
          }
        }
      }
    }
  });
  return out;
}

// A space at either end of a fragment is invisible in the search box, so it
// ranks as one character longer than it is.
function rank(c: Candidate): number {
  return c.cost + (c.body.startsWith(' ') || c.body.endsWith(' ') ? 1 : 0);
}

function byPreference(a: Candidate, b: Candidate): number {
  return rank(a) - rank(b) || a.spaces - b.spaces || a.line - b.line || b.start - a.start || a.end - b.end;
}

type Needle = Pick<Candidate, 'body' | 'head' | 'tail'>;

function fragment(c: Candidate, collisions?: (string | number)[]): Fragment {
  return { regex: c.regex, line: c.line, start: c.start, end: c.end, cost: c.cost, ...(collisions ? { collisions } : {}) };
}

const GRAM = 3;

export class Pool<K = string | number> {
  readonly targets: Target<K>[];
  #lines: string[] = [];
  // Target index per line, -1 for a foreign line.
  #owner: number[] = [];
  #grams = new Map<string, number[]>();

  constructor(targets: Target<K>[], foreign: string[] = []) {
    this.targets = targets;
    targets.forEach((t, i) => {
      for (const l of t.lines) this.#add(l, i);
    });
    for (const l of foreign) this.#add(l, -1);
  }

  #add(line: string, owner: number): void {
    const li = this.#lines.length;
    this.#lines.push(line);
    this.#owner.push(owner);
    const seen = new Set<string>();
    for (let k = 0; k + GRAM <= line.length; k++) {
      const g = line.slice(k, k + GRAM);
      if (seen.has(g)) continue;
      seen.add(g);
      const list = this.#grams.get(g);
      if (list) list.push(li);
      else this.#grams.set(g, [li]);
    }
  }

  // Calls `visit` with each line the needle matches, until it returns true.
  #scan(n: Needle, visit: (owner: number) => boolean): void {
    let list: number[] | undefined;
    for (let k = 0; k + GRAM <= n.body.length; k++) {
      const l = this.#grams.get(n.body.slice(k, k + GRAM));
      if (!l) return;
      if (!list || l.length < list.length) list = l;
    }
    const { body, head, tail } = n;
    const test = (s: string) =>
      head && tail ? s === body : head ? s.startsWith(body) : tail ? s.endsWith(body) : s.includes(body);
    if (list) {
      for (const li of list) if (test(this.#lines[li]) && visit(this.#owner[li])) return;
    } else {
      for (let li = 0; li < this.#lines.length; li++) if (test(this.#lines[li]) && visit(this.#owner[li])) return;
    }
  }

  #ordered(i: number, opts: SolveOptions): Candidate[] {
    const all = candidates(this.targets[i], opts).sort(byPreference);
    return opts.afterNumber ? [...all.filter((c) => c.afterNumber), ...all.filter((c) => !c.afterNumber)] : all;
  }

  solve(i: number, opts: SolveOptions = {}): Fragment | null {
    for (const c of this.#ordered(i, opts)) {
      let clash = false;
      this.#scan(c, (o) => (clash = o !== i));
      if (!clash) return fragment(c);
    }
    return null;
  }

  // For a target no fragment can single out (its wording is another
  // target's, or sits inside one): the fragment that matches the fewest
  // foreign lines, then the fewest other targets.
  solveLoose(i: number, opts: SolveOptions = {}): Fragment | null {
    let best: { c: Candidate; foreign: number; hits: Set<number> } | null = null;
    const worse = (foreign: number, hits: number) =>
      best !== null && (foreign > best.foreign || (foreign === best.foreign && hits >= best.hits.size));
    for (const c of this.#ordered(i, opts)) {
      let foreign = 0;
      const hits = new Set<number>();
      this.#scan(c, (o) => {
        if (o === -1) foreign++;
        else if (o !== i) hits.add(o);
        return worse(foreign, hits.size);
      });
      if (worse(foreign, hits.size)) continue;
      best = { c, foreign, hits };
      if (foreign === 0 && hits.size === 0) break;
    }
    if (!best) return null;
    return fragment(best.c, [...best.hits].map((j) => this.targets[j].key as string | number));
  }

  // For each set of 2 to `maxSize` targets that some fragment matches
  // exactly, and no foreign line, the cheapest such fragment: one search
  // term for the whole set.
  groups(opts: SolveOptions = {}, maxSize = 8): { keys: K[]; fragment: Fragment }[] {
    const seen = new Set<string>();
    const best = new Map<string, { idx: number[]; c: Candidate }>();
    this.targets.forEach((t) => {
      for (const c of candidates(t, opts)) {
        const id = `${c.head ? '^' : ''}${c.body}${c.tail ? '$' : ''}`;
        if (seen.has(id)) continue;
        seen.add(id);
        let foreign = false;
        const hit = new Set<number>();
        this.#scan(c, (o) => {
          if (o === -1) foreign = true;
          else hit.add(o);
          return foreign || hit.size > maxSize;
        });
        if (foreign || hit.size < 2 || hit.size > maxSize) continue;
        const idx = [...hit].sort((a, b) => a - b);
        const key = idx.join(':');
        const cur = best.get(key);
        if (!cur || byPreference(c, cur.c) < 0) best.set(key, { idx, c });
      }
    });
    return [...best.values()].map(({ idx, c }) => ({ keys: idx.map((j) => this.targets[j].key), fragment: fragment(c) }));
  }

  // Which targets, and whether any foreign line, a fragment matches.
  matches(n: Needle): { keys: K[]; foreign: boolean } {
    const hit = new Set<number>();
    let foreign = false;
    this.#scan(n, (o) => {
      if (o === -1) foreign = true;
      else hit.add(o);
      return false;
    });
    return { keys: [...hit].sort((a, b) => a - b).map((j) => this.targets[j].key), foreign };
  }
}
