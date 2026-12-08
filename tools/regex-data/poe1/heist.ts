// PoE1 heist contract jobs and targets. The app joins these unquoted, where a space splits the search.
import type { Context, Output } from '../lib/context';
import { expectList, fail } from '../lib/context';
import { Pool } from '../lib/solve';
import { displayLines, normalize, stripMarkup } from '../lib/text';
import { affixNameLines, propertyLines, RARITY_LINES, statusLines } from '../lib/tooltip';

interface Ref {
  Id?: string;
}

interface ObjectiveRow {
  BaseItemType: Ref;
  ValueMulti: number;
  Client: string;
}

interface ValueRow {
  ValueMultiLessThan: number;
  Description: string;
}

// poe.re's coin scale: the files hold only each target's multiplier, and saved minimum values use these units.
const COIN_SCALE = 1133;

// The solver never puts a `"` in a fragment, so spaces become one.
const noSpaces = (line: string) => line.replaceAll(' ', '"');

// A `#` stands for any number, so a fragment with a digit must avoid it.
const anyDigits = (line: string) => line.replaceAll('#', '0123456789');

export function heist(ctx: Context): Output[] {
  const { data, tables } = ctx.poe1;
  const jobs = tables.rows<{ Name: string }>('HeistJobs').map((j) => j.Name);
  const tiers = [...tables.rows<ValueRow>('HeistObjectiveValueDescriptions')].sort((a, b) => a.ValueMultiLessThan - b.ValueMultiLessThan);
  const tier = (multi: number) => tiers.find((t) => multi < t.ValueMultiLessThan)?.Description ?? '';
  const withValue = tables.clientString('ItemDisplayHeistContractObjectiveWithValue');
  const plain = tables.clientString('ItemDisplayHeistContractObjective');

  const objectives = tables.rows<ObjectiveRow>('HeistObjectives').map((o) => {
    const name = data.baseItems[o.BaseItemType.Id!]?.name;
    if (!name) fail('Heist', `no base item ${o.BaseItemType.Id}`);
    const value = tier(o.ValueMulti);
    const line = value ? withValue.replace('{0}', name).replace('{1}', value) : plain.replace('{0}', name);
    return { id: o.BaseItemType.Id!, name, multi: o.ValueMulti, client: o.Client, line: stripMarkup(line).toLowerCase() };
  });
  const targets = objectives.filter((o) => o.multi > 0).sort((a, b) => a.multi - b.multi || a.name.localeCompare(b.name));
  const targetLines = new Set(targets.map((t) => t.line));

  const jobLine = (job: string) => normalize(tables.clientString('ItemDisplayHeistContractJob').replace('{0}', '#').replace('{1}', job));
  const contracts = Object.entries(data.baseItems).filter(([, b]) => (b.item_class === 'HeistContract' || b.item_class === 'HeistBlueprint') && b.release_state === 'released');
  const bases = contracts.map(([, b]) => b);
  // Most quest contracts are quest items; the repeatable ones go to the stash.
  const stashed = new Set(contracts.map(([id]) => id));
  const questIds = new Set(
    tables
      .rows<{ HeistContractsKey: Ref; HeistObjectivesKey: Ref }>('HeistQuestContracts')
      .filter((q) => stashed.has(q.HeistContractsKey.Id!))
      .map((q) => q.HeistObjectivesKey.Id!),
  );
  const shown = objectives.filter((o) => o.multi > 0 || questIds.has(o.id));
  const mods = Object.entries(data.mods).filter(([, m]) => m.domain === 'heist_area' && (m.generation_type === 'prefix' || m.generation_type === 'suffix'));
  const clients = [...new Set(shown.map((o) => o.client).filter((c) => c))];
  const corpus = new Set<string>([
    ...RARITY_LINES,
    ...statusLines(tables),
    ...bases.map((b) => normalize(b.name)),
    ...tables.rareNameLines([...new Set(bases.flatMap((b) => b.tags))]),
    ...mods.flatMap(([, m]) => displayLines(m.text).map(normalize)),
    ...affixNameLines(mods),
    ...shown.filter((o) => !targetLines.has(o.line)).map((o) => normalize(o.line)),
    ...clients.map((c) => normalize(`${tables.clientString('ItemDisplayHeistClient')}: ${c}`)),
    ...clients.map((c) => normalize(tables.clientString('ItemDisplayHeistContractNPC').replace('{0}', c))),
    ...propertyLines(tables.clientString('ItemDisplayHeistContractLevel')),
    ...propertyLines(tables.clientString('ItemDisplayStringItemLevel')),
    ...['ItemDisplayHeistBlueprintWings', 'ItemDisplayHeistBlueprintRewardRooms', 'ItemDisplayHeistBlueprintEscapeRooms'].map((id) => normalize(`${tables.clientString(id)}: #/#`)),
    ...['ItemDescriptionHeistContract', 'ItemDescriptionHeistBlueprint'].flatMap((id) => displayLines(tables.clientString(id)).map(normalize)),
  ]);

  const notes: string[] = [];
  const jobPool = new Pool(
    jobs.map((j) => ({ key: j, lines: [noSpaces(jobLine(j))] })),
    [...corpus, ...targetLines].map(noSpaces),
  );
  const heistContractTypes: Record<string, { name: string; matchSafe: string }> = {};
  for (const [i, name] of jobs.entries()) {
    const frag = jobPool.solve(i);
    if (frag) heistContractTypes[name] = { name, matchSafe: frag.regex };
    else notes.push(`heist job unsolved: ${name}`);
  }

  // `t:.*frag` finds frag anywhere after a line's first "t:".
  const afterT = (line: string) => {
    const at = line.indexOf('t:');
    return at === -1 ? null : line.slice(at + 2);
  };
  const reachable = [...corpus, ...jobs.map(jobLine)].map(afterT).filter((l): l is string => l !== null);
  const targetPool = new Pool(
    targets.map((t) => ({ key: t.name, lines: [noSpaces(afterT(t.line)!)] })),
    reachable.map((l) => noSpaces(anyDigits(l))),
  );
  const heistTargetValues: Record<string, { name: string; coinValue: number; matchSafe: string }> = {};
  for (const [i, t] of targets.entries()) {
    const frag = targetPool.solve(i);
    if (frag) heistTargetValues[t.name] = { name: t.name, coinValue: Math.floor(t.multi * COIN_SCALE), matchSafe: frag.regex };
    else notes.push(`heist target unsolved: ${t.name}`);
  }

  const sortedJobs = Object.fromEntries(Object.entries(heistContractTypes).sort(([a], [b]) => a.localeCompare(b)));
  expectList('Heist contract types', Object.keys(sortedJobs), 5);
  expectList('Heist target values', Object.keys(heistTargetValues), 5);
  return [{ path: 'static/generated/poe1/Heist.min.json', data: { heistContractTypes: sortedJobs, heistTargetValues }, notes }];
}
