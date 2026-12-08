// PoE2 rare-item modifiers per item class, and the bases of each class.
import type { Context, Output } from '../lib/context';
import { expectList } from '../lib/context';
import { baseNames, buildItemRegex, classMods, generationCategories, itemClasses, type ItemRegex } from '../lib/items';
import { displayLines, normalize } from '../lib/text';
import { baseItemLines, gearLines } from '../lib/tooltip';

// Placeholder bases, and classes with a tab of their own.
const SKIP = new Set(['Hidden Items', 'Waystones']);

export function items(ctx: Context): Output[] {
  const { data, tables } = ctx.poe2;
  const gear = gearLines(tables);
  const entries: ItemRegex[] = [];
  const bases: { name: string; items: string[] }[] = [];
  const notes: string[] = [];
  for (const cls of itemClasses(data)) {
    if (SKIP.has(cls.name)) continue;
    const categories = generationCategories(data, cls);
    if (!categories.some((c) => c.category === 'prefix' || c.category === 'suffix')) continue;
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
    entries.push(built.entry);
    bases.push({ name: cls.name, items: baseNames(data, cls) });
  }
  expectList('Generated.Item', entries, 20);
  return [
    { path: 'static/generated/Generated.Item.min.json', data: entries, notes },
    { path: 'static/generated/Generated.Basetypes.Item.min.json', data: bases },
  ];
}
