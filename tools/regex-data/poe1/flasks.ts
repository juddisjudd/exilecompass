// A group is found by its mod text or by all of its tier names; a tier only by its own name.
import type { Context, Output } from '../lib/context';
import { expectList, fail } from '../lib/context';
import { solveAffixNames } from '../lib/affixNames';
import { buildFamilies, type Family } from '../lib/families';
import { spawnWeight, type Mod } from '../lib/gamedata';
import { classMods, itemClasses } from '../lib/items';
import { solveLines } from '../lib/lines';
import { requirementLines, templateLines } from '../lib/poe1Tooltip';
import { displayLines, normalize } from '../lib/text';
import { affixNameLines, baseItemLines, propertyLines, RARITY_LINES, statusLines } from '../lib/tooltip';

interface FlaskTag {
  name: string;
  sort: number;
  color: string;
}

interface FlaskModTier {
  level: number;
  name: string;
  value: string;
  regex: string;
}

interface FlaskModGroup {
  minLevel: number;
  description: string;
  regex: string;
  tag: FlaskTag;
  mods: FlaskModTier[];
}

const TEMPLATES = [
  'ItemDisplayFlaskLifeRecovery1Second',
  'ItemDisplayFlaskLifeRecoveryNSeconds',
  'ItemDisplayFlaskManaRecovery1Second',
  'ItemDisplayFlaskManaRecoveryNSeconds',
  'ItemDisplayFlaskBuffDuration1Second',
  'ItemDisplayFlaskBuffDurationNSeconds',
  'ItemDisplayChargesConsumptionOnUse1Charge',
  'ItemDisplayChargesConsumptionOnUseNCharges',
  'ItemDisplayCharges1Charge',
  'ItemDisplayChargesNCharges',
  'ItemDisplayChargesCurrentOfMax1',
  'ItemDisplayChargesCurrentOfMaxN',
  'ItemDescriptionFlask',
  'ItemDescriptionFlaskUtility1',
];

const TAGS: Record<string, FlaskTag> = {
  default: { name: 'default', sort: 0, color: '#fff' },
  life: { name: 'life', sort: 100, color: '#fab4bb' },
  Stun: { name: 'Stun', sort: 20, color: '#c4c4c4' },
  avoidailment: { name: 'avoidailment', sort: 60, color: '#c2ffe3' },
  ward: { name: 'ward', sort: 200, color: '#8c7df0' },
  leech: { name: 'leech', sort: 30, color: '#eeffe3' },
  ailment: { name: 'ailment', sort: 50, color: '#e9c7fc' },
  eleilment: { name: 'eleilment', sort: 45, color: '#c2ffe3' },
};

// First match on the stat ids wins; anything else is "life" when only recovery flasks roll it.
const TAG_RULES: [string, RegExp][] = [
  ['eleilment', /immun.*(chill|freeze|ignite|shock|burning)|(chill|freeze|ignite|shock|burning).*immun/],
  ['ailment', /immun|curse/],
  ['avoidailment', /avoid_(chill|freeze|ignite|shock)|self_(chill|freeze|shock)_/],
  ['Stun', /stun/],
  ['ward', /ward/],
  ['leech', /leech/],
];

const SLOT = /\(([+-]?\d+(?:\.\d+)?)[-—–]([+-]?\d+(?:\.\d+)?)\)|(\d+(?:\.\d+)?)/g;

function tagFor(mod: Mod, recoveryOnly: boolean): FlaskTag {
  const stats = mod.stats.map((s) => s.id).join(' ');
  for (const [tag, re] of TAG_RULES) if (re.test(stats)) return TAGS[tag];
  return recoveryOnly ? TAGS.life : TAGS.default;
}

export function flasks(ctx: Context): Output[] {
  const { data, tables } = ctx.poe1;
  const classes = itemClasses(data).filter((c) => c.name.endsWith(' Flasks'));
  const utility = classes.find((c) => c.name === 'Utility Flasks');
  if (classes.length < 4 || !utility) fail('FlaskMods', `expected four flask classes, got ${classes.map((c) => c.name).join(', ')}`);

  const mods = new Map<string, Mod>();
  for (const c of classes) for (const gen of ['prefix', 'suffix']) for (const [id, m] of classMods(data, c, gen)) mods.set(id, m);
  const { families } = buildFamilies([...mods], { bonusThreshold: Infinity });

  const bases = classes.flatMap((c) => c.bases);
  const baseNames = [...new Set(bases.map((b) => data.baseItems[b].name))];
  const buffLines = bases.flatMap((b) => {
    const buff = (data.baseItems[b] as { grants_buff?: { stat_text?: string[] } | null }).grants_buff;
    return (buff?.stat_text ?? []).flatMap((t) => displayLines(t)).map(normalize);
  });
  const tagSets = classes.flatMap((c) => c.tagSets);
  const otherMods = Object.values(data.mods).filter(
    (m) =>
      m.text &&
      m.generation_type !== 'prefix' &&
      m.generation_type !== 'suffix' &&
      ((m.domain === 'flask' && m.generation_type === 'unique') || tagSets.some((t) => spawnWeight(m, t) > 0)),
  );
  const uniqueNames = Object.values(data.json<Record<string, { item_class: string; name: string }>>('uniques'))
    .filter((u) => u.item_class === 'Flask')
    .map((u) => normalize(u.name));

  const tooltip = [
    ...baseItemLines(data, bases),
    ...buffLines,
    ...otherMods.flatMap((m) => displayLines(m.text).map(normalize)),
    ...uniqueNames,
    ...templateLines(tables, TEMPLATES),
    ...propertyLines(tables.clientString('Quality')),
    ...RARITY_LINES,
    ...statusLines(tables),
    ...requirementLines(tables),
  ];
  const names = affixNameLines([...mods]);
  // A text fragment must not run across the spaces of a magic name line either.
  const prefixNames = [...mods.values()].filter((m) => m.generation_type === 'prefix').map((m) => m.name.toLowerCase());
  const suffixNames = [...mods.values()].filter((m) => m.generation_type === 'suffix').map((m) => m.name.toLowerCase());
  const lowerBases = baseNames.map((b) => b.toLowerCase());
  const joins = new Set<string>();
  for (const p of new Set(prefixNames.map((n) => n.slice(-3)))) for (const b of new Set(lowerBases.map((n) => n.slice(0, 4)))) joins.add(`${p} ${b}`);
  for (const b of new Set(lowerBases.map((n) => n.slice(-3)))) for (const s of new Set(suffixNames.map((n) => n.slice(0, 4)))) joins.add(`${b} ${s}`);

  const text = solveLines(families, [...tooltip, ...names, ...joins], { number: true, innerNumbers: true, maxLength: 32 });
  const nameSolve = solveAffixNames(
    [...mods.values()].map((m) => ({ name: m.name, prefix: m.generation_type === 'prefix' })),
    baseNames,
    [...tooltip, ...families.flatMap((f) => f.lines)],
  );
  const nameOwners = new Map<string, Set<string>>();
  for (const f of families) for (const id of f.mods) {
    const n = data.mods[id].name.toLowerCase();
    if (!nameOwners.has(n)) nameOwners.set(n, new Set());
    nameOwners.get(n)!.add(f.key);
  }

  const notes: string[] = [];
  const group = (f: Family): FlaskModGroup => {
    const tierIds = [...f.mods].sort((a, b) => data.mods[b].required_level - data.mods[a].required_level);
    const tierNames = tierIds.map((id) => data.mods[id].name);
    const tiers = tierIds.map((id) => {
      const m = data.mods[id];
      const name = nameSolve.best(m.name);
      if (!name.exact) notes.push(`flask tier name shared with another line: ${m.name}`);
      return { level: m.required_level, name: m.name, value: displayLines(m.text).join(' '), regex: name.regex };
    });

    const pick = text.pick(f);
    const options: string[] = [];
    if (pick && !pick.loose && pick.exclusive) options.push(pick.fragment.regex);
    const byName = nameSolve.group(tierNames);
    if (byName.exact && tierNames.every((n) => nameOwners.get(n.toLowerCase())!.size === 1)) options.push(byName.regex);
    let regex = options.sort((a, b) => a.length - b.length)[0];
    if (!regex) {
      if (!pick) fail('FlaskMods', `no fragment for ${f.text.join(' / ')}`);
      notes.push(`flask group shares its fragment with another group: ${f.text.join(' / ')}`);
      regex = pick.fragment.regex;
    }

    const onUtility = f.mods.some((id) => utility!.generations.get(f.generation)?.has(id));
    return {
      minLevel: f.level,
      description: f.text.map((l) => l.replace(SLOT, '#')).join(' '),
      regex,
      tag: tagFor(data.mods[f.mods[0]], !onUtility),
      mods: tiers,
    };
  };

  const byDescription = (a: FlaskModGroup, b: FlaskModGroup) => (a.description < b.description ? -1 : a.description > b.description ? 1 : 0);
  const flaskPrefix = families.filter((f) => f.generation === 'prefix').map(group).sort(byDescription);
  const flaskSuffix = families.filter((f) => f.generation === 'suffix').map(group).sort(byDescription);
  expectList('FlaskMods prefixes', flaskPrefix, 10);
  expectList('FlaskMods suffixes', flaskSuffix, 10);
  return [{ path: 'static/generated/poe1/FlaskMods.min.json', data: { flaskPrefix, flaskSuffix }, notes }];
}
