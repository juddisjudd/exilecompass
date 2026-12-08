// Rare-item modifiers for one item class, in the shape both Regex tabs read:
// { basetype, categoryRegex: [{ category, warnings, modifiers }] }. Every
// family of every category is solved in one pool, since they can all sit on
// the same item.
import { buildFamilies, type Family } from './families';
import type { GameData, Mod } from './gamedata';
import { solveLines } from './lines';
import type { Fragment } from './solve';
import { numberSlots } from './text';
import { affixNameLines } from './tooltip';

export type AffixType = 'PREFIX' | 'SUFFIX';

export interface ItemCategory {
  category: string;
  affixtype: AffixType;
  mods: [string, Mod][];
}

export interface ItemStat {
  id: string;
  min: number;
  max: number;
  numberIndex: number;
  hasRange: boolean;
}

export interface ItemModifier {
  desc: string;
  regex: string;
  start: number;
  end: number;
  disabled: number[];
  before: number[];
  on: number[];
  after: number[];
  affixtype: AffixType;
  stats: ItemStat[];
  affixes: { name: string; desc: string }[];
}

export interface ItemRegex {
  basetype: string;
  categoryRegex: { category: string; warnings: string[]; modifiers: ItemModifier[] }[];
}

export interface ItemClassInfo {
  // The class's display name, which both apps key item data by.
  name: string;
  id: string | undefined;
  bases: string[];
  tagSets: Set<string>[];
  // generation_type → ids of the mods that can spawn on some base of the class.
  generations: Map<string, Set<string>>;
}

const SLOT = /\(([+-]?\d+(?:\.\d+)?)[-—–]([+-]?\d+(?:\.\d+)?)\)|(\d+(?:\.\d+)?)/g;

function placeholders(line: string): string {
  return line.replace(SLOT, '#');
}

function plainText(mod: Mod): string {
  return (mod.text ?? '')
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$2')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/\n/g, '|');
}

// Classes with at least one released base, from mods_by_base, which already
// resolved which mods each base's tags can roll.
export function itemClasses(data: GameData): ItemClassInfo[] {
  const idByName = new Map(Object.entries(data.itemClasses).map(([id, c]) => [c.name, id]));
  const out: ItemClassInfo[] = [];
  for (const [name, sets] of Object.entries(data.modsByBase)) {
    if (!name) continue;
    const bases = new Set<string>();
    const tagSets: Set<string>[] = [];
    const generations = new Map<string, Set<string>>();
    for (const [tags, entry] of Object.entries(sets)) {
      const released = entry.bases.filter((b) => data.baseItems[b]?.release_state === 'released');
      if (released.length === 0) continue;
      for (const b of released) bases.add(b);
      tagSets.push(new Set(tags.split(',')));
      for (const [gen, types] of Object.entries(entry.mods)) {
        let ids = generations.get(gen);
        if (!ids) generations.set(gen, (ids = new Set()));
        for (const weights of Object.values(types)) for (const [id, w] of Object.entries(weights)) if (w > 0) ids.add(id);
      }
    }
    if (bases.size === 0) continue;
    const order = [...bases].sort((a, b) => data.baseItems[a].drop_level - data.baseItems[b].drop_level || data.baseItems[a].name.localeCompare(data.baseItems[b].name));
    out.push({ name, id: idByName.get(name), bases: order, tagSets, generations });
  }
  return out;
}

export function baseNames(data: GameData, cls: ItemClassInfo): string[] {
  return [...new Set(cls.bases.map((b) => data.baseItems[b].name))];
}

export function classMods(data: GameData, cls: ItemClassInfo, generation: string): [string, Mod][] {
  return [...(cls.generations.get(generation) ?? [])].map((id) => [id, data.mods[id]] as [string, Mod]).filter(([, m]) => m?.text);
}

// Generation types a rare of the class never shows (unique, legacy league
// and weapon-tree mods), or that have no affix of their own to search for.
const NOT_CATEGORIES = new Set(['unique', 'scourge_upside', 'scourge_downside', 'weapon_tree', 'weapon_tree_recombined', 'enchantment']);

// One category per generation type the class rolls: prefix, suffix,
// corrupted, eldritch implicits and the league ones (logbook, memory altar,
// chart). `names` renames a generation type to the category the app keys
// saved selections by.
export function generationCategories(data: GameData, cls: ItemClassInfo, names: Record<string, string> = {}): ItemCategory[] {
  return [...cls.generations.keys()]
    .filter((gen) => !NOT_CATEGORIES.has(gen))
    .map((gen) => ({ category: names[gen] ?? gen, affixtype: gen === 'suffix' ? 'SUFFIX' : 'PREFIX', mods: classMods(data, cls, gen) }) as ItemCategory)
    .filter((c) => c.mods.length > 0);
}

// Which stat each number slot shows: the stat whose range on the first tier
// is that slot's range, else the stat in the same position.
function statIds(fam: Family, firstTier: Mod): string[] {
  const slots = fam.text.flatMap((l) => numberSlots(l));
  const tierSlots = (firstTier.text ?? '').split('\n').flatMap((l) => numberSlots(l));
  return slots.map((_, i) => {
    const t = tierSlots[i];
    const hit = t && firstTier.stats.find((s) => (s.min === t[0] && s.max === t[1]) || (s.min === t[1] && s.max === t[0]));
    return hit?.id ?? firstTier.stats[i]?.id ?? '';
  });
}

function modifier(fam: Family, frag: Fragment, affixtype: AffixType, decimals: Set<string>, mods: Record<string, Mod>): ItemModifier {
  const descLines = fam.text.map(placeholders);
  const offsets: number[] = [];
  let at = 0;
  for (const l of descLines) {
    offsets.push(at);
    at += l.length + 1;
  }
  const slotLine: number[] = [];
  const slotPos: number[] = [];
  const slotOrdinal: number[] = [];
  descLines.forEach((l, li) => {
    let n = 0;
    for (let i = 0; i < l.length; i++) {
      if (l[i] !== '#') continue;
      slotLine.push(li);
      slotPos.push(i);
      slotOrdinal.push(n++);
    }
  });
  const ranges = fam.text.flatMap((l) => numberSlots(l));
  const ids = statIds(fam, mods[fam.mods[0]]);
  const stats: ItemStat[] = ranges.map(([a, b], i) => ({
    id: ids[i] ?? '',
    min: Math.min(a, b),
    max: Math.max(a, b),
    numberIndex: i,
    hasRange: a !== b,
  }));

  // The app swaps a value into the fragment's first `\d+` only, so a slot
  // inside the fragment takes a value when it is that first number.
  const disabled: number[] = [];
  const before: number[] = [];
  const on: number[] = [];
  const after: number[] = [];
  let firstInside = true;
  stats.forEach((s, i) => {
    if (slotLine[i] !== frag.line) return disabled.push(i);
    if (slotPos[i] < frag.start) return s.hasRange ? before.push(i) : disabled.push(i);
    if (slotPos[i] >= frag.end) return s.hasRange ? after.push(i) : disabled.push(i);
    const first = firstInside;
    firstInside = false;
    const plain = slotPos[i] === frag.start || !decimals.has(`${slotLine[i]}:${slotOrdinal[i]}`);
    return first && plain && s.hasRange ? on.push(i) : disabled.push(i);
  });

  const tiers = [...fam.mods].sort((x, y) => mods[x].required_level - mods[y].required_level);
  return {
    desc: descLines.join('|'),
    regex: frag.regex,
    start: offsets[frag.line] + frag.start,
    end: offsets[frag.line] + frag.end,
    disabled,
    before,
    on,
    after,
    affixtype,
    stats,
    affixes: tiers.map((id) => ({ name: plainText(mods[id]), desc: mods[id].name })),
  };
}

export function buildItemRegex(
  basetype: string,
  categories: ItemCategory[],
  foreign: string[],
  mods: Record<string, Mod>,
): { entry: ItemRegex; notes: string[] } {
  const perCategory = categories.map((c) => ({ ...c, families: buildFamilies(c.mods, { bonusThreshold: Infinity }).families }));
  const solved = solveLines(
    perCategory.flatMap((c) => c.families),
    [...foreign, ...affixNameLines(categories.flatMap((c) => c.mods))],
    { number: true, innerNumbers: true, maxLength: 40 },
  );

  const notes: string[] = [];
  const entry: ItemRegex = { basetype, categoryRegex: [] };
  for (const c of [...perCategory].sort((a, b) => a.category.localeCompare(b.category))) {
    const warnings: string[] = [];
    const modifiers: ItemModifier[] = [];
    for (const f of c.families) {
      const pick = solved.pick(f);
      if (!pick) {
        notes.push(`${basetype} ${c.category}: no fragment for ${f.text.join(' / ')}`);
        continue;
      }
      const m = modifier(f, pick.fragment, c.affixtype, pick.decimals, mods);
      // A single line shared with a hybrid is still exactly that line.
      if (!pick.exclusive && (f.lines.length > 1 || pick.loose)) warnings.push(`${c.category}: ${m.desc}`);
      modifiers.push(m);
    }
    if (modifiers.length === 0) continue;
    modifiers.sort((a, b) => a.desc.localeCompare(b.desc));
    entry.categoryRegex.push({ category: c.category, warnings, modifiers });
  }
  return { entry, notes };
}
