// Every non-name line a gem can print is foreign, so no fragment finds a gem through its stats.
import type { Context, Output } from '../lib/context';
import { expectList, fail } from '../lib/context';
import { requirementLines, templateLines } from '../lib/poe1Tooltip';
import { Pool } from '../lib/solve';
import { normalize, stripMarkup } from '../lib/text';
import { propertyLines, RARITY_LINES, statusLines } from '../lib/tooltip';

interface SkillGem {
  base_item: { display_name: string; id: string; release_state: string } | null;
  color: 'r' | 'g' | 'b' | 'w';
  gem_type: string;
  grants_skills: string[] | null;
  secondary_granted_effect: string | null;
  skill_name: string | null;
  style: string;
  support_text: string | null;
  tags: string[] | null;
}

interface StatSet {
  static?: { stat_text?: Record<string, string>; quality_stats?: { stat: string }[] };
  per_level?: Record<string, { stat_text?: Record<string, string> }>;
}

interface Skill {
  active_skill?: { description?: string | null };
  stat_sets?: StatSet[];
}

interface GemOptions {
  c: 'r' | 'g' | 'b' | 'w';
  support: boolean;
}

const PROPERTY_LABELS = [
  'Level',
  'Quality',
  'Experience',
  'ItemDisplaySkillGemManaMultiplier',
  'ItemDisplaySkillGemManaReserved',
  'ItemDisplaySkillGemManaCost',
  'ItemDisplaySkillGemCastTime',
  'ItemDisplaySkillGemCriticalStrikeChance',
  'ItemDisplaySkillGemCooldownTime',
  'ItemDisplaySkillGemSoulsPerUse',
  'ItemDisplaySkillGemPreventSoulGainDuration',
  'ItemDisplaySkillGemDamageEffectiveness',
  'ItemDisplaySkillGemManaCostOverride',
  'ItemDisplaySkillGemManaReservationOverride',
];

const TEMPLATES = [
  'ItemDisplaySkillGemSoulsCanStoreUse',
  'ItemDisplaySkillGemSoulsCanStoreUses',
  'ItemDescriptionSkillGem',
  'ItemDescriptionActiveSkillGem',
  'ItemDescriptionSupportSkillGem',
  'ItemDescriptionGemQualityStatDivider',
  'ItemPopupAlternateGemItem',
  'CannotLevelGemLabel',
];

// Property values as a gem prints them: "Cost: 26 Mana", "Cast Time: 0.65 sec".
const VALUE_SHAPES = ['# sec', '# sec (# uses)', '# mana', '# life', '#% mana', '#% life', '# (max)', '#/#', '#%'];

// Java's String.hashCode of the lower-cased name, as the old data had, so saved selections carry over.
function nameId(name: string): number {
  let h = 0;
  for (const c of name.toLowerCase()) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  return h;
}

// Transfigured gems print their own name; every other gem prints its item's.
function printedName(g: SkillGem): string {
  return g.style === 'default' ? g.base_item!.display_name : (g.skill_name ?? g.base_item!.display_name);
}

function obtainable(name: string): boolean {
  return /[a-z]/i.test(name) && !name.startsWith('[') && !/^playtest /i.test(name);
}

function lines(text: string | null | undefined): string[] {
  if (!text) return [];
  return stripMarkup(text)
    .replace(/\{[^}]*\}/g, '#')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .map(normalize);
}

export function gems(ctx: Context): Output[] {
  const { data, tables } = ctx.poe1;
  const all = data.json<Record<string, SkillGem>>('skill_gems');
  const skills = data.json<Record<string, Skill>>('skills');
  const tagNames = new Map(Object.entries(data.json<Record<string, string>>('gem_tags')));

  const byName = new Map<string, SkillGem>();
  const released = Object.values(all).filter((g) => g.base_item?.release_state === 'released');
  for (const g of released) {
    const name = printedName(g);
    if (!obtainable(name)) continue;
    const cur = byName.get(name);
    // Battle-royale copies share the name and come second.
    if (!cur || (/Royale/.test(cur.base_item!.id) && !/Royale/.test(g.base_item!.id))) byName.set(name, g);
  }

  const foreign = new Set<string>([...RARITY_LINES.map((l) => l.replace('normal', 'gem')), ...statusLines(tables), ...requirementLines(tables)]);
  for (const id of PROPERTY_LABELS) {
    const label = tables.optionalClientString(id);
    if (!label) continue;
    for (const l of propertyLines(label)) foreign.add(l);
    for (const v of VALUE_SHAPES) foreign.add(`${normalize(label)}: ${v}`);
  }
  for (const l of templateLines(tables, TEMPLATES)) foreign.add(l);
  for (const g of released) {
    const tags = (g.tags ?? []).map((t) => tagNames.get(t)).filter((t): t is string => !!t);
    if (tags.length) foreign.add(normalize(tags.join(', ')));
    for (const l of lines(g.support_text)) foreign.add(l);
    for (const id of [...(g.grants_skills ?? []), g.secondary_granted_effect].filter((s): s is string => !!s)) {
      const skill = skills[id];
      if (!skill) continue;
      for (const l of lines(skill.active_skill?.description)) foreign.add(l);
      for (const set of skill.stat_sets ?? []) {
        for (const t of Object.values(set.static?.stat_text ?? {})) for (const l of lines(t)) foreign.add(l);
        for (const q of set.static?.quality_stats ?? []) for (const l of lines(q.stat)) foreign.add(l);
        for (const level of Object.values(set.per_level ?? {})) for (const t of Object.values(level.stat_text ?? {})) for (const l of lines(t)) foreign.add(l);
      }
    }
  }

  const names = [...byName.keys()];
  const lower = new Set(names.map((n) => n.toLowerCase()));
  const pool = new Pool(
    names.map((n) => ({ key: n, lines: [n.toLowerCase()] })),
    [...foreign].filter((l) => !lower.has(l)),
  );
  const notes: string[] = [];
  const seen = new Map<number, string>();
  const tokens = names.map((name, i) => {
    let frag = pool.solve(i);
    if (!frag) {
      frag = pool.solveLoose(i);
      notes.push(`gem unsolved, loose fragment: ${name}`);
    }
    if (!frag) fail('Gems', `no fragment at all for ${name}`);
    const id = nameId(name);
    if (seen.has(id)) fail('Gems', `id collision between ${seen.get(id)} and ${name}`);
    seen.set(id, name);
    const g = byName.get(name)!;
    const options: GemOptions = { c: g.color, support: g.gem_type === 'support' };
    return { id, regex: frag.regex, rawText: name, generalizedText: `^${name.toLowerCase()}$`, options };
  });
  tokens.sort((a, b) => a.id - b.id);
  expectList('Gems', tokens, 500);
  return [{ path: 'static/generated/poe1/Gems.min.json', data: tokens, notes }];
}
