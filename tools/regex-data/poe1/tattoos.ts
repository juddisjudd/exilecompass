// PoE1 tattoos, solved against runegrafts too: they share a tab, and the Runegraft search can add tattoos.
import type { Context, Output } from '../lib/context';
import { expectList } from '../lib/context';
import { Pool, type SolveOptions } from '../lib/solve';
import { displayLines, normalize, stripMarkup } from '../lib/text';
import { RARITY_LINES, statusLines } from '../lib/tooltip';

interface TattooItemRef {
  item: string;
  item_name: string;
  target_name: string;
  target_qualifier: string | null;
  enabled_in_challenge_league: boolean | null;
}

interface TattooEntry {
  type: string;
  limit: string | null;
  stat_text: string[];
  tattoos: TattooItemRef[];
}

export interface TattooItem {
  name: string;
  description: string;
  runegraft: boolean;
  // Drops in the current league; the rest only sit in old stashes.
  drops: boolean;
  lines: string[];
}

export interface TattooCorpus {
  items: TattooItem[];
  // Lines every tattoo or runegraft tooltip can show.
  shared: string[];
}

export const TATTOO_SOLVE: SolveOptions = { number: true, innerNumbers: true };

export function tattooCorpus(ctx: Context): TattooCorpus {
  const { data, tables } = ctx.poe1;
  const entries = data.json<Record<string, TattooEntry>>('tattoos');
  const replaces = tables.clientString('TattooDisplayReplaces');
  const replacesSpecific = tables.clientString('TattooDisplayReplacesSpecific');
  const limited = tables.clientString('PassiveSkillTattooLimitReminder');
  const items = new Map<string, TattooItem>();
  const shared = new Set<string>([
    ...RARITY_LINES,
    normalize(`${tables.clientString('ItemDisplayStringRarity')}: ${tables.clientString('ItemDisplayStringCurrency')}`),
    normalize(`${tables.clientString('ItemDisplayStackSize')}: #/#`),
    ...statusLines(tables),
  ]);
  for (const id of ['ItemDisplayTattooAdjacentAllocatedRequirement', 'ItemDisplayTattooAdjacentAllocatedRequirement1']) {
    const adjacent = normalize(tables.clientString(id));
    shared.add(`# ${adjacent}`);
    shared.add(normalize(tables.clientString('ItemDisplayTattooRequirementMaximum').replace('{0}', `# ${adjacent}`)));
  }
  for (const entry of Object.values(entries)) {
    for (const ref of entry.tattoos) {
      const base = data.baseItems[ref.item];
      if (!base || base.release_state !== 'released' || base.name.startsWith('[')) continue;
      for (const l of displayLines(String(base.properties?.directions ?? ''))) shared.add(normalize(l));
      if (items.has(base.name)) continue;
      const stats = entry.stat_text.flatMap((t) => displayLines(t));
      const target = ref.target_qualifier
        ? replacesSpecific.replace('{0}', ref.target_qualifier).replace('{1}', ref.target_name)
        : replaces.replace('{0}', ref.target_name);
      items.set(base.name, {
        name: base.name,
        description: stats.join(' / '),
        runegraft: entry.type === 'AlternateMastery',
        drops: ref.enabled_in_challenge_league === true,
        lines: [base.name, target, ...stats, ...(entry.limit ? [limited.replace('{0}', entry.limit)] : [])].map((l) => normalize(stripMarkup(l))),
      });
    }
  }
  return { items: [...items.values()], shared: [...shared] };
}

export function solveTattooItems(corpus: TattooCorpus, wanted: (i: TattooItem) => boolean, kind: string) {
  const targets = corpus.items.filter(wanted).sort((a, b) => a.name.localeCompare(b.name));
  const foreign = [...corpus.shared, ...corpus.items.filter((i) => !wanted(i)).flatMap((i) => i.lines)];
  const pool = new Pool(
    targets.map((t) => ({ key: t.name, lines: t.lines })),
    foreign,
  );
  const solved: { item: TattooItem; regex: string }[] = [];
  const notes: string[] = [];
  targets.forEach((item, i) => {
    const frag = pool.solve(i, TATTOO_SOLVE);
    if (frag) solved.push({ item, regex: frag.regex });
    else notes.push(`${kind} unsolved: ${item.name}`);
  });
  return { solved, notes };
}

export function tattoos(ctx: Context): Output[] {
  const { solved, notes } = solveTattooItems(tattooCorpus(ctx), (i) => !i.runegraft && i.drops, 'tattoo');
  const data = solved.map(({ item, regex }) => ({ tattoo: item.name, description: item.description, regex }));
  expectList('Tattoo', data, 20);
  return [{ path: 'static/generated/poe1/Tattoo.min.json', data, notes }];
}
