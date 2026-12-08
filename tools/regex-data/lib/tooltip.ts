// The lines of an item tooltip that are not its mods: property labels, the
// rare name, status lines. A fragment that matches any of them would match
// every item of that kind, so they go into each pool as foreign lines.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GameData, Mod } from './gamedata';
import { normalize, stripMarkup } from './text';

interface Ref {
  Id?: string;
  Ids?: string[];
}

interface WordRow {
  Wordlist: Ref;
  Text: string;
  SpawnWeight_Tags: Ref;
  SpawnWeight_Values: number[];
}

interface ClientStringRow {
  Id: string;
  Text: string;
}

export class Tables {
  readonly dir: string;
  #cache = new Map<string, unknown[]>();

  constructor(dir: string) {
    this.dir = dir;
  }

  rows<T>(name: string): T[] {
    let v = this.#cache.get(name);
    if (!v) {
      const path = join(this.dir, `${name}.json`);
      if (!existsSync(path)) throw new Error(`table ${name} not exported to ${this.dir}`);
      const raw = JSON.parse(readFileSync(path, 'utf8'));
      v = Array.isArray(raw) ? raw : (raw.rows ?? Object.values(raw));
      this.#cache.set(name, v!);
    }
    return v as T[];
  }

  #strings: Map<string, string> | null = null;

  clientString(id: string): string {
    this.#strings ??= new Map(this.rows<ClientStringRow>('ClientStrings').map((r) => [r.Id, r.Text]));
    const s = this.#strings.get(id);
    if (s === undefined) throw new Error(`ClientStrings has no ${id}`);
    return stripMarkup(s);
  }

  optionalClientString(id: string): string | null {
    try {
      return this.clientString(id);
    } catch {
      return null;
    }
  }

  // Rare item names are an ITEM_PREFIX word followed by an ITEM_SUFFIX word
  // (" Abyss", leading space included). Each word goes in whole, and the
  // join between them as every last-three/first-three pairing, so a short
  // fragment that straddles the space is caught as well.
  rareNameLines(tags: string[]): string[] {
    const have = new Set(tags);
    const spawns = (w: WordRow) => {
      const t = w.SpawnWeight_Tags.Ids ?? [];
      for (let i = 0; i < t.length; i++) if (have.has(t[i])) return w.SpawnWeight_Values[i] > 0;
      return false;
    };
    const words = this.rows<WordRow>('Words');
    const prefixes = words.filter((w) => w.Wordlist.Id === 'ITEM_PREFIX' && spawns(w)).map((w) => w.Text.toLowerCase());
    const suffixes = words.filter((w) => w.Wordlist.Id === 'ITEM_SUFFIX' && spawns(w)).map((w) => w.Text.toLowerCase());
    const lines = new Set<string>();
    for (const p of prefixes) lines.add(p);
    for (const s of suffixes) lines.add(s.trimStart());
    const tails = new Set(prefixes.map((p) => p.slice(-3)));
    const heads = new Set(suffixes.map((s) => s.slice(0, 4)));
    for (const t of tails) for (const h of heads) lines.add(`${t}${h}`);
    return [...lines];
  }
}

// A property line as the tooltip prints it, in every shape a value takes.
export function propertyLines(label: string): string[] {
  const l = normalize(stripMarkup(label));
  return [l, `${l}: #`, `${l}: +#%`, `${l}: #%`, `${l}: -#%`];
}

export const RARITY_LINES = ['rarity: normal', 'rarity: magic', 'rarity: rare', 'rarity: unique'];

const GEAR_LABELS = [
  'ItemDisplayArmourArmour',
  'ItemDisplayArmourEvasionRating',
  'ItemDisplayArmourEnergyShield',
  'ItemDisplayArmourWard',
  'ItemDisplayWeaponPhysicalDamage',
  'ItemDisplayWeaponElementalDamage',
  'ItemDisplayWeaponChaosDamage',
  'ItemDisplayWeaponCriticalStrikeChance',
  'ItemDisplayWeaponAttacksPerSecond',
  'ItemDisplayWeaponReloadTime',
  'ItemDisplayShieldBlockChance',
  'ItemDisplayStringSockets',
  'ItemDisplayStringItemLevel',
  'ItemDisplaySpiritValue',
  'ItemDisplayBeltCharmSlots',
  'ItemDisplayStackSize',
  'Quality',
  'Level',
  'StrengthShort',
  'DexterityShort',
  'IntelligenceShort',
];

const STATUS_LINES = [
  'ItemPopupCorrupted',
  'ItemPopupMirrored',
  'ItemPopupSplit',
  'ItemPopupUnidentified',
  'ItemPopupSanctified',
  'ItemPopupShaperItem',
  'ItemPopupElderItem',
  'ItemPopupSynthesisedItem',
  'ItemPopupFracturedItem',
  'ItemPopupSearingExarchItem',
  'ItemPopupEaterofWorldsItem',
  'ItemPopupCrusaderItem',
  'ItemPopupHunterItem',
  'ItemPopupRedeemerItem',
  'ItemPopupWarlordItem',
  'ItemPopupRequirements',
];

export function statusLines(tables: Tables): string[] {
  return STATUS_LINES.map((id) => tables.optionalClientString(id)?.toLowerCase()).filter((s): s is string => !!s);
}

// Property, requirement and status lines every equippable item can show.
export function gearLines(tables: Tables): string[] {
  const out = new Set<string>(RARITY_LINES);
  for (const id of GEAR_LABELS) {
    const label = tables.optionalClientString(id);
    if (label) for (const l of propertyLines(label)) out.add(l);
  }
  const range = tables.optionalClientString('ItemDisplayWeaponRange');
  if (range) out.add(normalize(range.replace('{0}', '#')));
  for (const l of statusLines(tables)) out.add(l);
  const level = normalize(tables.clientString('Level'));
  const attrs = ['StrengthShort', 'DexterityShort', 'IntelligenceShort'].map((id) => normalize(tables.clientString(id)));
  for (let mask = 0; mask < 8; mask++) {
    const parts = [`${level} #`, ...attrs.filter((_, i) => mask & (1 << i)).map((a) => `# ${a}`)];
    out.add(`requires: ${parts.join(', ')}`);
  }
  return [...out];
}

// A magic item is named "<prefix name> <base> <suffix name>", so the affix
// names are tooltip text as well.
export function affixNameLines(mods: [string, Mod][]): string[] {
  return [...new Set(mods.map(([, m]) => m.name.trim().toLowerCase()).filter((n) => n !== ''))];
}

export function baseItemLines(data: GameData, ids: string[]): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    const b = data.baseItems[id];
    if (!b) continue;
    out.add(normalize(b.name));
    for (const key of ['description', 'directions'] as const) {
      const v = b.properties?.[key];
      if (typeof v === 'string') for (const l of stripMarkup(v).split('\n')) if (l.trim()) out.add(normalize(l.trim()));
    }
    for (const t of b.implicit_text ?? []) for (const l of stripMarkup(t).split('\n')) if (l.trim()) out.add(normalize(l.trim()));
  }
  return [...out];
}
