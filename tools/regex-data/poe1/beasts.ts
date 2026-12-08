// PoE1 beasts the Bestiary can still capture.
import type { Context, Output } from '../lib/context';
import { expectList } from '../lib/context';
import { Pool } from '../lib/solve';
import { displayLines, normalize, stripMarkup } from '../lib/text';
import { RARITY_LINES, statusLines } from '../lib/tooltip';

interface Ref {
  Id?: string;
  Ids?: string[];
  RowIndex?: number;
}

interface CapturableRow {
  MonsterVarietiesKey: Ref;
  BestiaryGroupsKey: Ref | null;
  BestiaryGenusKey: Ref | null;
  IsDisabled: boolean;
}

interface VarietyRow {
  Id: string;
  Name: string;
  TagsKeys: Ref | null;
  ModsKeys: Ref | string[] | null;
}

interface RecipeRow {
  Description: string;
  BestiaryRecipeComponentKeys: Ref;
  Category: Ref;
  GameMode: Ref | null;
}

interface ComponentRow {
  Id: string;
  BestiaryCapturableMonstersKey: Ref | null;
}

interface BeastEntry {
  id: number;
  beast: string;
  recipe: string;
  regex: string;
  harvest: boolean;
  family: string;
  group: string;
}

const ids = (r: Ref | string[] | null): string[] => (Array.isArray(r) ? r : (r?.Ids ?? []));

export function beasts(ctx: Context): Output[] {
  const { data, tables } = ctx.poe1;
  const capturable = tables.rows<CapturableRow>('BestiaryCapturableMonsters');
  const varieties = new Map(tables.rows<VarietyRow>('MonsterVarieties').map((v) => [v.Id, v]));
  const groups = new Map(tables.rows<{ Id: string; Name: string; BestiaryFamiliesKey: Ref | null }>('BestiaryGroups').map((g) => [g.Id, g]));
  const families = new Map(tables.rows<{ Id: string; Name: string }>('BestiaryFamilies').map((f) => [f.Id, f.Name]));
  const genus = tables.rows<{ Name: string; Name2: string }>('BestiaryGenus');
  const categories = tables.rows<{ Text: string }>('BestiaryRecipeCategories');
  const components = new Map(tables.rows<ComponentRow>('BestiaryRecipeComponent').map((c) => [c.Id, c]));

  // Ruthless has its own recipe list.
  const recipes = new Map<number, string[]>();
  for (const r of tables.rows<RecipeRow>('BestiaryRecipes')) {
    if (r.GameMode?.Id === 'RUTHLESS') continue;
    const text = stripMarkup(`${categories[r.Category.RowIndex!].Text} - ${r.Description}`);
    for (const id of ids(r.BestiaryRecipeComponentKeys)) {
      const row = components.get(id)?.BestiaryCapturableMonstersKey?.RowIndex;
      if (row === undefined) continue;
      const list = recipes.get(row) ?? [];
      if (!list.includes(text)) list.push(text);
      recipes.set(row, list);
    }
  }

  const label = (id: string, value: string) => normalize(`${tables.clientString(id)}: ${value}`);
  const foreign = new Set<string>([
    ...RARITY_LINES,
    ...statusLines(tables),
    label('ItemDisplayStringRarity', tables.clientString('ItemDisplayStringCurrency')),
    normalize(`${tables.clientString('ItemDisplayStackSize')}: #/#`),
    normalize(tables.clientString('ItemDescriptionItemisedCapturedMonster')),
    ...genus.flatMap((g) => [label('ItemDisplayMonsterGenus', g.Name), normalize(g.Name2)]),
    ...[...groups.values()].map((g) => label('ItemDisplayMonsterGroup', g.Name)),
    ...[...families.values()].map((f) => label('ItemDisplayMonsterFamily', f)),
  ]);
  const imprinted = data.baseItems['Metadata/Items/Currency/CurrencyItemisedCapturedMonster'];
  if (imprinted) foreign.add(normalize(imprinted.name));
  for (const m of Object.values(data.mods)) {
    if (m.domain !== 'monster' || !['prefix', 'suffix', 'bestiary'].includes(m.generation_type)) continue;
    if (!m.spawn_weights.some((w) => w.weight > 0)) continue;
    if (m.name.trim()) foreign.add(m.name.trim().toLowerCase());
    for (const l of displayLines(m.text)) foreign.add(normalize(l));
  }

  const entries: Omit<BeastEntry, 'regex'>[] = [];
  const seen = new Set<string>();
  capturable.forEach((c, row) => {
    const variety = varieties.get(c.MonsterVarietiesKey.Id!);
    if (!variety?.Name) return;
    const name = variety.Name.trim();
    // A beast that can no longer be captured is still in some old menagerie.
    if (c.IsDisabled) {
      foreign.add(normalize(name));
      return;
    }
    for (const id of ids(variety.ModsKeys)) {
      const mod = data.mods[id];
      if (mod?.name.trim()) foreign.add(mod.name.trim().toLowerCase());
    }
    if (seen.has(name)) return;
    seen.add(name);
    const group = c.BestiaryGroupsKey?.Id ? groups.get(c.BestiaryGroupsKey.Id) : undefined;
    const recipe = recipes.get(row) ?? [];
    entries.push({
      id: row,
      beast: name,
      recipe: recipe.join('; '),
      harvest: ids(variety.TagsKeys).some((t) => t.startsWith('harvest_')),
      family: (group?.BestiaryFamiliesKey?.Id && families.get(group.BestiaryFamiliesKey.Id)) || '',
      group: group?.Name ?? '',
    });
  });
  entries.sort((a, b) => a.beast.localeCompare(b.beast));
  for (const e of entries) foreign.delete(normalize(e.beast));

  const pool = new Pool(
    entries.map((e) => ({ key: e.beast, lines: [normalize(e.beast)] })),
    [...foreign],
  );
  const out: BeastEntry[] = [];
  const notes: string[] = [];
  entries.forEach((e, i) => {
    const frag = pool.solve(i);
    if (frag) out.push({ id: e.id, beast: e.beast, recipe: e.recipe, regex: frag.regex, harvest: e.harvest, family: e.family, group: e.group });
    else notes.push(`beast unsolved: ${e.beast}`);
  });
  expectList('BeastRegex', out, 20);
  return [{ path: 'static/generated/poe1/BeastRegex.min.json', data: out, notes }];
}
