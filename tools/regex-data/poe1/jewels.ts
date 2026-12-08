// Regular and abyss jewel mods, solved in one pool since a jewel tab holds both kinds.
import type { Context, Output } from '../lib/context';
import { expectList, fail } from '../lib/context';
import { solveAffixNames } from '../lib/affixNames';
import { buildFamilies, type Family } from '../lib/families';
import type { GameData, Mod } from '../lib/gamedata';
import { classMods, itemClasses, type ItemClassInfo } from '../lib/items';
import { solveLines } from '../lib/lines';
import { requirementLines, templateLines } from '../lib/poe1Tooltip';
import { displayLines, normalize } from '../lib/text';
import { affixNameLines, baseItemLines, RARITY_LINES, statusLines } from '../lib/tooltip';

interface JewelRegex {
  mod: string;
  regex: string;
  regexAffix: string;
  isPrefix: boolean;
  isAbyss: boolean;
}

const TEMPLATES = ['ItemDescriptionPassiveJewel', 'ItemDescriptionAbyssJewel', 'ItemDisplayAbyssalJewel', 'ItemDisplayRequirementFromJewel'];

const RANGE = /\(([+-]?\d+(?:\.\d+)?)-([+-]?\d+(?:\.\d+)?)\)/g;

// Cluster jewels have their own picker (Items), so only the socketable kinds count here.
function regularMods(data: GameData, gen: string): [string, Mod][] {
  const out = new Map<string, Mod>();
  for (const [tags, entry] of Object.entries(data.modsByBase['Jewels'] ?? {})) {
    if (tags.split(',').some((t) => t.startsWith('expansion_jewel'))) continue;
    if (!entry.bases.some((b) => data.baseItems[b]?.release_state === 'released')) continue;
    for (const weights of Object.values(entry.mods[gen] ?? {})) for (const [id, w] of Object.entries(weights)) if (w > 0 && data.mods[id]?.text) out.set(id, data.mods[id]);
  }
  return [...out];
}

function families(mods: [string, Mod][]): Family[] {
  return buildFamilies(mods, { bonusThreshold: Infinity }).families;
}

export function jewels(ctx: Context): Output[] {
  const { data, tables } = ctx.poe1;
  const classes = itemClasses(data);
  const jewelClass = classes.find((c) => c.name === 'Jewels');
  const abyssClass = classes.find((c) => c.name === 'Abyss Jewels');
  if (!jewelClass || !abyssClass) fail('Jewel', 'no Jewels or Abyss Jewels class in mods_by_base');

  const regular = { prefix: regularMods(data, 'prefix'), suffix: regularMods(data, 'suffix') };
  const abyss = { prefix: classMods(data, abyssClass, 'prefix'), suffix: classMods(data, abyssClass, 'suffix') };
  const regularFamilies = [...families(regular.prefix), ...families(regular.suffix)];
  const abyssFamilies = [...families(abyss.prefix), ...families(abyss.suffix)];
  const own = [...regular.prefix, ...regular.suffix, ...abyss.prefix, ...abyss.suffix];
  const ownIds = new Set(own.map(([id]) => id));

  const classOf = (c: ItemClassInfo) => [...c.generations.keys()].flatMap((gen) => classMods(data, c, gen));
  const otherLines = [...classOf(jewelClass), ...classOf(abyssClass)].filter(([id]) => !ownIds.has(id)).flatMap(([, m]) => displayLines(m.text).map(normalize));
  const bases = [...jewelClass.bases, ...abyssClass.bases];
  const baseNames = [...new Set(bases.map((b) => data.baseItems[b].name))];
  const uniqueNames = Object.values(data.json<Record<string, { item_class: string; name: string }>>('uniques'))
    .filter((u) => u.item_class === 'Jewel')
    .map((u) => normalize(u.name));
  const tags = new Set([...jewelClass.tagSets, ...abyssClass.tagSets].flatMap((t) => [...t]));

  const tooltip = [
    ...baseItemLines(data, bases),
    ...otherLines,
    ...uniqueNames,
    ...tables.rareNameLines([...tags]),
    ...templateLines(tables, TEMPLATES),
    ...RARITY_LINES,
    ...statusLines(tables),
    ...requirementLines(tables),
  ];
  const names = affixNameLines(own);
  const prefixNames = own.filter(([, m]) => m.generation_type === 'prefix').map(([, m]) => m.name.toLowerCase());
  const suffixNames = own.filter(([, m]) => m.generation_type === 'suffix').map(([, m]) => m.name.toLowerCase());
  const lowerBases = baseNames.map((b) => b.toLowerCase());
  // A text fragment must not run across the spaces of a magic name line either.
  const joins = new Set<string>();
  for (const p of new Set(prefixNames.map((n) => n.slice(-3)))) for (const b of new Set(lowerBases.map((n) => n.slice(0, 4)))) joins.add(`${p} ${b}`);
  for (const b of new Set(lowerBases.map((n) => n.slice(-3)))) for (const s of new Set(suffixNames.map((n) => n.slice(0, 4)))) joins.add(`${b} ${s}`);

  const all = [...regularFamilies, ...abyssFamilies];
  const text = solveLines(all, [...tooltip, ...names, ...joins], { number: true, innerNumbers: true, maxLength: 40 });
  const nameSolve = solveAffixNames(
    own.map(([, m]) => ({ name: m.name, prefix: m.generation_type === 'prefix' })),
    baseNames,
    [...tooltip, ...all.flatMap((f) => f.lines)],
  );

  const notes: string[] = [];
  // The picker lists each mod at its top tier, and a magic search looks for that tier's name.
  const entry = (isAbyss: boolean) => (f: Family): JewelRegex | null => {
    const top = data.mods[f.mods.reduce((a, b) => (data.mods[b].required_level > data.mods[a].required_level ? b : a))];
    const label = `${isAbyss ? 'abyss' : 'regular'} jewel ${f.text.join(' / ')}`;
    const pick = text.pick(f);
    if (!pick) {
      notes.push(`${label}: no text fragment`);
      return null;
    }
    if (pick.loose) notes.push(`${label}: text fragment also matches other lines`);
    const affix = nameSolve.best(top.name);
    if (!affix.exact) notes.push(`${label}: name "${top.name}" is shared with another line`);
    return {
      mod: displayLines(top.text)
        .map((l) => l.replace(RANGE, (_, a: string, b: string) => (Number(a) <= Number(b) ? `(${a}—${b})` : `(${b}—${a})`)))
        .join('|'),
      regex: pick.fragment.regex,
      regexAffix: affix.regex,
      isPrefix: f.generation === 'prefix',
      isAbyss,
    };
  };
  const byMod = (a: JewelRegex, b: JewelRegex) => (a.mod < b.mod ? -1 : a.mod > b.mod ? 1 : 0);
  const jewelRegular = regularFamilies.map(entry(false)).filter((e): e is JewelRegex => e !== null).sort(byMod);
  const jewelAbyss = abyssFamilies.map(entry(true)).filter((e): e is JewelRegex => e !== null).sort(byMod);
  expectList('Jewel regular', jewelRegular, 50);
  expectList('Jewel abyss', jewelAbyss, 50);
  return [{ path: 'static/generated/poe1/Jewel.min.json', data: { jewelRegular, jewelAbyss }, notes }];
}
