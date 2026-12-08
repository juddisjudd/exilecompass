// PoE1 map modifiers, and the table of single fragments that exclude a whole
// set of them at once (the app's "bad mods" search gets long fast).
import type { Context, Output } from '../lib/context';
import { expectList } from '../lib/context';
import { buildFamilies } from '../lib/families';
import { spawnWeight } from '../lib/gamedata';
import { stableId } from '../lib/hash';
import { classMods, itemClasses } from '../lib/items';
import { solveFamilies } from '../lib/tokens';
import { affixNameLines, baseItemLines, propertyLines, RARITY_LINES, statusLines } from '../lib/tooltip';

const MAP_LABELS = [
  'ItemDisplayMapTier',
  'ItemDisplayMapQuantityIncrease',
  'ItemDisplayMapRarityIncrease',
  'ItemDisplayMapPackSizeIncrease',
  'ItemDisplayMapMapItemDropChanceIncrease',
  'ItemDisplayMapItemsDropCorruptedChance',
  'ItemDisplayMapConversionShaper',
  'ItemDisplayMapConversionElder',
  'ItemDisplayMapConversionConqueror',
  'ItemDisplayMapConversionUnique',
  'ItemDisplayMapConversionChargedCompass',
  'ItemDisplayMapConversionMavenInvite',
  'ItemDisplayMapConversionMemoryLine',
  'ItemDisplayMapConversionSection',
  'ItemDisplayMapMapDropBonus',
  'ItemDisplayMapScarabDropBonus',
  'ItemDisplayMapCurrencyDropBonus',
  'ItemDisplayMapDivinationCardDropBonus',
  'ItemDisplayMapGoldIncrease',
  'ItemDisplayMapDropScalingBonus',
  'Quality',
];

// The app tries groups of at most this many selected mods.
const MAX_GROUP = 8;

export function mapMods(ctx: Context): Output[] {
  const { data, tables } = ctx.poe1;
  const maps = itemClasses(data).find((c) => c.name === 'Maps');
  if (!maps) throw new Error('[regex-data] MapMods: no Maps class in mods_by_base');
  const mods = [...classMods(data, maps, 'prefix'), ...classMods(data, maps, 'suffix')];
  const { families, bonus } = buildFamilies(mods);
  const foreign = [
    ...bonus,
    ...affixNameLines(mods),
    ...MAP_LABELS.flatMap((id) => {
      const label = tables.optionalClientString(id);
      return label ? propertyLines(label) : [];
    }),
    ...RARITY_LINES,
    ...statusLines(tables),
    ...baseItemLines(data, maps.bases),
    ...tables.rareNameLines(['map', 'default']),
  ];
  // Nightmare (tier 17) mods roll only where the map has the uber tier tag.
  const regular = maps.tagSets.filter((t) => !t.has('uber_tier_map'));
  const nightmare = (ids: string[]) => ids.every((id) => regular.every((t) => spawnWeight(data.mods[id], t) === 0));
  // Map tokens never take a value, so a fragment may run across numbers.
  const opts = { number: true, innerNumbers: true, maxLength: 32 };
  const set = solveFamilies(families, foreign, (f) => ({ nm: nightmare(f.mods), prefix: f.generation === 'prefix' }), { ...opts, separator: '|' });
  expectList('MapMods', set.tokens, 50);

  const regexById = new Map(set.tokens.map((t) => [t.id, t.regex]));
  const optimizationTable: Record<string, { ids: number[]; regex: string; weight: number; count: number }> = {};
  // A fragment matching a set of lines finds every mod printing one of them.
  for (const g of set.lines.pool.groups(opts, MAX_GROUP)) {
    const keys = new Set(g.keys.flatMap((line) => [...set.lines.owners.get(line)!]));
    const ids = [...keys].map((k) => stableId(k)).sort((a, b) => a - b);
    if (ids.length < 2 || ids.length > MAX_GROUP || !ids.every((id) => regexById.has(id))) continue;
    const separate = ids.reduce((n, id) => n + regexById.get(id)!.length, ids.length - 1);
    const weight = separate - g.fragment.regex.length;
    const key = ids.join(':');
    if (weight <= 0 || (optimizationTable[key] && optimizationTable[key].weight >= weight)) continue;
    optimizationTable[key] = { ids, regex: g.fragment.regex, weight, count: ids.length };
  }

  return [
    {
      path: 'static/generated/poe1/MapMods.min.json',
      data: { tokens: set.tokens, optimizationTable },
      notes: set.unsolved.map((u) => `map mod unsolved: ${u}`),
    },
  ];
}
