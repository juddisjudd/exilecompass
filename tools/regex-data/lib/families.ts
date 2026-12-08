// Tiers of one modifier collapse into a family: the same wording, with each
// number widened to cover every tier. Lines that most families share (PoE2's
// "#% more Waystones found in Area", 3.30's "Atlas Drops" bonus) identify
// nothing, so they are split off as bonus lines.
import { spawnTags, type Mod } from './gamedata';
import { displayLines, mergeSlots, normalize, numberSlots, withSlots } from './text';

export interface Family {
  key: string;
  text: string[];
  lines: string[];
  mods: string[];
  generation: string;
  name: string;
  tags: string[];
  level: number;
}

export interface FamilyResult {
  families: Family[];
  bonus: string[];
}

export function buildFamilies(
  mods: [string, Mod][],
  opts: { bonusThreshold?: number; keyOf?: (id: string, mod: Mod, lines: string[]) => string } = {},
): FamilyResult {
  const threshold = opts.bonusThreshold ?? 3;
  const usedBy = new Map<string, Set<string>>();
  for (const [, m] of mods) {
    for (const l of displayLines(m.text)) {
      const n = normalize(l);
      if (!usedBy.has(n)) usedBy.set(n, new Set());
      usedBy.get(n)!.add(m.type || m.groups[0] || '');
    }
  }
  const bonus = new Set([...usedBy].filter(([, s]) => s.size >= threshold).map(([n]) => n));

  const byKey = new Map<string, { display: string[][]; mods: [string, Mod][] }>();
  for (const [id, m] of mods) {
    const own = displayLines(m.text).filter((l) => !bonus.has(normalize(l)));
    if (own.length === 0) continue;
    const key = opts.keyOf ? opts.keyOf(id, m, own) : own.map(normalize).join('\n');
    if (!byKey.has(key)) byKey.set(key, { display: [], mods: [] });
    const e = byKey.get(key)!;
    e.display.push(own);
    e.mods.push([id, m]);
  }

  const families: Family[] = [];
  for (const [key, e] of byKey) {
    const template = e.display[0];
    const text = template.map((line, li) => {
      const all = e.display.filter((d) => d.length === template.length).map((d) => numberSlots(d[li]));
      return withSlots(line, mergeSlots(all));
    });
    const tags = new Set<string>();
    for (const [, m] of e.mods) for (const t of spawnTags(m)) tags.add(t);
    const first = e.mods[0][1];
    families.push({
      key,
      text,
      lines: template.map(normalize),
      mods: e.mods.map(([id]) => id),
      generation: first.generation_type,
      name: first.name,
      tags: [...tags],
      level: Math.min(...e.mods.map(([, m]) => m.required_level)),
    });
  }
  return { families, bonus: [...bonus] };
}
