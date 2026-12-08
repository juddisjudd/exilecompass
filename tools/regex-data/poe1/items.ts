// PoE1 rare-item modifiers per item class, and the bases of each class.
// Beyond what mods_by_base lists, gear also rolls influenced and fossil
// (delve) mods; those are resolved here from spawn tags.
import type { Context, Output } from '../lib/context';
import { expectList } from '../lib/context';
import { spawnWeight, type Mod } from '../lib/gamedata';
import { baseNames, buildItemRegex, classMods, generationCategories, itemClasses, type ItemClassInfo, type ItemRegex } from '../lib/items';
import { displayLines, normalize } from '../lib/text';
import { baseItemLines, gearLines } from '../lib/tooltip';

interface InfluenceTagRow {
  ItemClass: { Id: string };
  Influence: { Id: string };
  Tag: { Id: string };
}

const INFLUENCES: Record<string, string> = {
  SHAPER: 'shaper',
  ELDER: 'elder',
  CRUSADER: 'crusader',
  ADJUDICATOR: 'adjudicator',
  EYRIE: 'eyrie',
  BASILISK: 'basilisk',
};

// Placeholder bases, and classes with a tab of their own.
const SKIP = new Set(['Hidden Items', 'Maps']);

const ELDRITCH: Record<string, string> = {
  exarch_implicit: 'searing_exarch_implicit',
  eater_implicit: 'eater_of_worlds_implicit',
};

function spawnsOn(mod: Mod, cls: ItemClassInfo): boolean {
  return cls.tagSets.some((tags) => spawnWeight(mod, tags) > 0);
}

function influenced(mod: Mod, cls: ItemClassInfo, tag: string): boolean {
  return cls.tagSets.some((tags) => spawnWeight(mod, tags) === 0 && spawnWeight(mod, new Set([...tags, tag])) > 0);
}

// Influenced mods for one influence tag, plus their Maven-elevated tiers:
// those have weight 0 since only the Maven's Orb makes them, and count when
// a live mod of the same group still rolls there (an old prefix version of
// a mod moved to suffix stays out).
function influenceMods(affixes: [string, Mod][], cls: ItemClassInfo, tag: string): [string, Mod][] {
  const group = (m: Mod) => `${m.generation_type}:${m.groups.join(',')}`;
  const live = affixes.filter(([, m]) => influenced(m, cls, tag));
  const groups = new Set(live.map(([, m]) => group(m)));
  const elevated = affixes.filter(([id, m]) => /maven/i.test(id) && m.spawn_weights.some((w) => w.tag === tag) && groups.has(group(m)));
  return [...live, ...elevated];
}

export function items(ctx: Context): Output[] {
  const { data, tables } = ctx.poe1;
  const gear = gearLines(tables);
  const influenceTags = new Map<string, [string, string][]>();
  for (const r of tables.rows<InfluenceTagRow>('InfluenceTags')) {
    const name = INFLUENCES[r.Influence.Id];
    if (!name) continue;
    const list = influenceTags.get(r.ItemClass.Id) ?? [];
    list.push([name, r.Tag.Id]);
    influenceTags.set(r.ItemClass.Id, list);
  }
  const all = Object.entries(data.mods).filter(([, m]) => m.text);
  const pick = (domain: string) => all.filter(([, m]) => m.domain === domain && (m.generation_type === 'prefix' || m.generation_type === 'suffix'));
  const itemAffixes = pick('item');
  const delve = pick('delve');

  const entries: Record<string, ItemRegex> = {};
  const bases: { name: string; items: string[] }[] = [];
  const notes: string[] = [];
  for (const cls of itemClasses(data)) {
    if (SKIP.has(cls.name)) continue;
    const categories = generationCategories(data, cls, ELDRITCH);
    if (!categories.some((c) => c.category === 'prefix' || c.category === 'suffix')) continue;
    const affixtype = (gen: string) => (gen === 'suffix' ? 'SUFFIX' : 'PREFIX');
    if (classMods(data, cls, 'prefix').some(([, m]) => m.domain === 'item')) {
      for (const [name, tag] of influenceTags.get(cls.id ?? '') ?? []) {
        const mods = influenceMods(itemAffixes, cls, tag);
        for (const gen of ['prefix', 'suffix']) {
          categories.push({ category: `${gen}_${name}`, affixtype: affixtype(gen), mods: mods.filter(([, m]) => m.generation_type === gen) });
        }
      }
      for (const gen of ['prefix', 'suffix']) {
        categories.push({ category: `delve_${gen}`, affixtype: affixtype(gen), mods: delve.filter(([, m]) => m.generation_type === gen && spawnsOn(m, cls)) });
      }
    }
    const tags = new Set(cls.tagSets.flatMap((s) => [...s]));
    const foreign = [
      ...gear,
      ...baseItemLines(data, cls.bases),
      ...tables.rareNameLines([...tags]),
      ...classMods(data, cls, 'unique').flatMap(([, m]) => displayLines(m.text).map(normalize)),
    ];
    const built = buildItemRegex(cls.name, categories, foreign, data.mods);
    notes.push(...built.notes);
    if (built.entry.categoryRegex.length === 0) continue;
    entries[cls.name] = built.entry;
    bases.push({ name: cls.name, items: baseNames(data, cls) });
  }
  expectList('ItemMods', Object.keys(entries), 20);
  return [
    { path: 'static/generated/poe1/ItemMods.min.json', data: entries, notes },
    { path: 'static/generated/poe1/ItemBases.min.json', data: bases },
  ];
}
