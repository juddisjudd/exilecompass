// PoE1 tooltip lines that come from ClientStrings templates rather than mods.
import { normalize } from './text';
import type { Tables } from './tooltip';

function clean(text: string): string {
  return text.replace(/<[^>]*>/g, '').replace(/[{}]/g, '');
}

// Each template with its `{n}` slots as `#`, one entry per printed line.
export function templateLines(tables: Tables, ids: string[]): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    const s = tables.optionalClientString(id);
    if (!s) continue;
    for (const l of clean(s.replace(/\{\d+\}/g, '#')).split(/\r?\n/)) if (l.trim()) out.add(normalize(l.trim()));
  }
  return [...out];
}

// "Requires Level 68, 98 Str, 68 Int" with every subset of the attributes.
export function requirementLines(tables: Tables): string[] {
  const head = normalize(`${tables.clientString('ItemRequirementsLabel')}${tables.clientString('Level')} #`);
  const attrs = ['StrengthShort', 'DexterityShort', 'IntelligenceShort'].map((id) => normalize(tables.clientString(id)));
  const out: string[] = [];
  for (let mask = 0; mask < 8; mask++) out.push([head, ...attrs.filter((_, i) => mask & (1 << i)).map((a) => `# ${a}`)].join(', '));
  return out;
}
