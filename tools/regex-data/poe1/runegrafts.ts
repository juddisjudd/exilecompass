// PoE1 runegrafts, solved against tattoo tooltips too (see tattoos.ts).
import type { Context, Output } from '../lib/context';
import { expectList } from '../lib/context';
import { solveTattooItems, tattooCorpus } from './tattoos';

export function runegrafts(ctx: Context): Output[] {
  const { solved, notes } = solveTattooItems(tattooCorpus(ctx), (i) => i.runegraft && i.drops, 'runegraft');
  const data = solved.map(({ item, regex }) => ({ runegraft: item.name, description: item.description, regex }));
  expectList('Runegraft', data, 10);
  return [{ path: 'static/generated/poe1/Runegraft.min.json', data, notes }];
}
