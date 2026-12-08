// PoE2 waystone and precursor tablet modifiers.
import type { Context, Output } from '../lib/context';
import { expectList } from '../lib/context';
import { buildFamilies } from '../lib/families';
import { spawnTags, type Mod } from '../lib/gamedata';
import { solveFamilies } from '../lib/tokens';
import { affixNameLines, baseItemLines, propertyLines, RARITY_LINES, statusLines } from '../lib/tooltip';

function rolled(ctx: Context, domain: string): [string, Mod][] {
  return Object.entries(ctx.poe2.data.mods).filter(
    ([, m]) => m.domain === domain && (m.generation_type === 'prefix' || m.generation_type === 'suffix') && m.text && spawnTags(m).length > 0,
  );
}

const WAYSTONE_LABELS = [
  'ItemDisplayMapTier',
  'ItemDisplayMapMonsterEffectiveness',
  'ItemDisplayMapItemRarity',
  'ItemDisplayMapPack',
  'ItemDisplayMapMonsterRarity',
  'NumberOfPortalsPerWaystone',
  'ItemDisplayMapWaystoneDropChance',
  'ItemDisplayMapExperienceGained',
  'ItemDisplayMapMagicMonsterQuantityBonus',
  'ItemDisplayMapRareMonsterQuantityBonus',
];

export function waystones(ctx: Context): Output[] {
  const { data, tables } = ctx.poe2;
  const mods = rolled(ctx, 'area');
  const { families, bonus } = buildFamilies(mods);
  const bases = Object.entries(data.baseItems).filter(([, b]) => b.name.startsWith('Waystone') && b.release_state === 'released');
  const foreign = [
    ...bonus,
    ...affixNameLines(mods),
    ...WAYSTONE_LABELS.flatMap((id) => propertyLines(tables.clientString(id))),
    ...RARITY_LINES,
    ...statusLines(tables),
    ...baseItemLines(data, bases.map(([id]) => id)),
    ...tables.rareNameLines(['map']),
  ];
  const set = solveFamilies(families, foreign, (f) => ({ name: f.name, prefix: f.generation === 'prefix', tags: f.tags }), { afterNumber: true });
  expectList('Generated.Waystone', set.tokens, 20);
  return [
    {
      path: 'static/generated/Generated.Waystone.min.json',
      data: { tokens: set.tokens, optimizationTable: {} },
      notes: set.unsolved.map((u) => `waystone unsolved: ${u}`),
    },
  ];
}

export function tablets(ctx: Context): Output[] {
  const { data, tables } = ctx.poe2;
  const mods = rolled(ctx, 'tablet');
  const { families, bonus } = buildFamilies(mods);
  const bases = Object.entries(data.baseItems).filter(([, b]) => b.item_class === 'TowerAugmentation' && b.release_state === 'released');
  const foreign = [
    ...bonus,
    ...affixNameLines(mods),
    ...RARITY_LINES,
    ...statusLines(tables),
    ...baseItemLines(data, bases.map(([id]) => id)),
    ...tables.rareNameLines(['tower_augment']),
    `# ${tables.clientString('AtlasModUsesRemainingPlural').replace('{0} ', '').toLowerCase()}`,
  ];
  const tag = (t: string) => (t === 'tower_augment' ? 'default' : t.replace(/^tower_augment_/, ''));
  const set = solveFamilies(families, foreign, (f) => ({ prefix: f.generation === 'prefix', tags: [...new Set(f.tags.map(tag))] }), { afterNumber: true });
  expectList('Generated.Tablet', set.tokens, 20);
  return [
    {
      path: 'static/generated/Generated.Tablet.min.json',
      data: { tokens: set.tokens, optimizationTable: {} },
      notes: set.unsolved.map((u) => `tablet unsolved: ${u}`),
    },
  ];
}
