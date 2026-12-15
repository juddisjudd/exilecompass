// Ported from poe.re's poe/src/pages/maps/OptimizedMapOutput.ts +
// poe/src/utils/regex/OptimizeRegexResult.ts. Only the ENGLISH MapStaticStatRegex
// fragments are ported (see PoE1 regex research notes — every other language
// there is either an untranslated copy of English or, for the map-mod tokens
// themselves, not bundled by this app at all).
import { generateNumberRegex } from '#lib/regex/numberRegex.js';
import type { MapModsData } from '../types';
import { appendResultExtras, type MapModsSettings } from '../settings';

const STATIC = {
  atlasDrops: 'as d.*',
  packsize: 'r pa.*',
  mapdrop: 're maps.*',
  itemrarity: 'm rar.*',
  currency: 'cy:.*',
  threads: 'e thr.*',
  divination: 'e div.*',
  quality_quantity: 'ty \\(Quantity\\):.*',
  quality_currency: '\\(Curr.*',
  quality_divination: '\\(div.*',
  quality_rarity: '\\(rar.*',
  quality_packsize: 'ze\\).*',
  quality_threads: '\\(th.*',
  rarity_prefix: 'y: ',
  rarity_normal: 'n',
  rarity_magic: 'm',
  rarity_rare: 'r',
  corrupted: 'pte',
  unidentified: 'tified',
};

function distinct<T>(arr: T[]): T[] {
  return Array.from(new Set(arr));
}

const tokenMapCache = new WeakMap<MapModsData, Map<number, MapModsData['tokens'][number]>>();
const sortedOptCache = new WeakMap<MapModsData, Array<{ ids: number[]; regex: string }>>();

function getTokenMap(data: MapModsData): Map<number, MapModsData['tokens'][number]> {
  let map = tokenMapCache.get(data);
  if (!map) {
    map = new Map(data.tokens.map((t) => [t.id, t]));
    tokenMapCache.set(data, map);
  }
  return map;
}

function getSortedOptEntries(data: MapModsData): Array<{ ids: number[]; regex: string }> {
  let list = sortedOptCache.get(data);
  if (!list) {
    list = Object.values(data.optimizationTable).sort(
      (a, b) => b.ids.length - a.ids.length || a.regex.length - b.regex.length,
    );
    sortedOptCache.set(data, list);
  }
  return list;
}

function idToRegex(id: number, data: MapModsData): string | undefined {
  return getTokenMap(data).get(id)?.regex;
}

function optimizedRegexTokens(selectedIds: number[], data: MapModsData): string[] {
  const tokenMap = getTokenMap(data);
  const remaining = new Set<number>(selectedIds.filter((id) => tokenMap.has(id)));
  const optimizedRegex: string[] = [];

  if (remaining.size >= 2) {
    for (const entry of getSortedOptEntries(data)) {
      if (entry.ids.length > remaining.size) continue;
      if (entry.ids.every((id) => remaining.has(id))) {
        optimizedRegex.push(entry.regex);
        for (const id of entry.ids) remaining.delete(id);
        if (remaining.size < 2) break;
      }
    }
  }

  for (const id of remaining) {
    const token = tokenMap.get(id);
    if (token) optimizedRegex.push(token.regex);
  }
  return distinct(optimizedRegex);
}

function isNightmareId(id: number, data: MapModsData): boolean {
  return getTokenMap(data).get(id)?.options.nm === true;
}

function getSelectedIds(settings: MapModsSettings, ids: number[], data: MapModsData): number[] {
  return settings.displayNightmareMods ? ids : ids.filter((id) => !isNightmareId(id, data));
}

function generateBadMods(settings: MapModsSettings, data: MapModsData): string {
  const active = getSelectedIds(settings, settings.badIds, data);
  if (active.length === 0) return '';
  const tokens = optimizedRegexTokens(active, data);
  return tokens.length > 0 ? `"!${tokens.join('|')}"` : '';
}

function onlyUnique(value: string, index: number, array: string[]): boolean {
  return array.indexOf(value) === index;
}

function generateGoodMods(settings: MapModsSettings, data: MapModsData): string {
  if (settings.goodIds.length === 0) return '';
  const tokens = getSelectedIds(settings, settings.goodIds, data)
    .map((id) => idToRegex(id, data))
    .filter((e): e is string => e !== undefined)
    .filter(onlyUnique);
  if (tokens.length === 0) return '';

  if (settings.allGoodMods) {
    return tokens.map((token) => (token.includes(' ') ? `"${token}"` : token)).join(' ');
  }
  return `"${tokens.join('|')}"`;
}

function addQuantifier(prefix: string, value: string): string {
  if (value === '') return '';
  return `"${prefix}${value}%"`;
}

function yieldQualifier(settings: MapModsSettings): string {
  const result = [
    addQuantifier(STATIC.atlasDrops, generateNumberRegex(settings.atlasDrops, settings.optimizeQuant)),
    addQuantifier(STATIC.packsize, generateNumberRegex(settings.packsize, settings.optimizePacksize)),
    addQuantifier(STATIC.mapdrop, generateNumberRegex(settings.mapDropChance, settings.optimizeQuant)),
    addQuantifier(STATIC.itemrarity, generateNumberRegex(settings.itemRarity, settings.optimizeQuant)),
    addQuantifier(STATIC.currency, generateNumberRegex(settings.currency, settings.optimizeQuant)),
    addQuantifier(STATIC.threads, generateNumberRegex(settings.threads, settings.optimizeQuant)),
    addQuantifier(STATIC.divination, generateNumberRegex(settings.divination, settings.optimizeQuant)),
  ].filter((e) => e !== '');
  if (!settings.anyYield || result.length === 0) return result.join(' ');
  return `"${result.map((e) => e.slice(1, -1)).join('|')}"`;
}

function qualityQualifier(settings: MapModsSettings): string {
  const q = settings.quality;
  const result = [
    addQuantifier(STATIC.quality_quantity, generateNumberRegex(q.quantity, settings.optimizeQuality)),
    addQuantifier(STATIC.quality_currency, generateNumberRegex(q.currency, settings.optimizeQuality)),
    addQuantifier(STATIC.quality_divination, generateNumberRegex(q.divination, settings.optimizeQuality)),
    addQuantifier(STATIC.quality_rarity, generateNumberRegex(q.rarity, settings.optimizeQuality)),
    addQuantifier(STATIC.quality_packsize, generateNumberRegex(q.packSize, settings.optimizeQuality)),
    addQuantifier(STATIC.quality_threads, generateNumberRegex(q.threads, settings.optimizeQuality)),
  ].filter((e) => e !== '');

  if (settings.anyQuality) {
    if (result.length === 0) return '';
    return `"${result.map((e) => e.slice(1, -1)).join('|')}"`;
  }
  return result.join(' ');
}

function addRarityRegex(settings: MapModsSettings): string {
  const { normal, magic, rare } = settings.filterRarity;
  const include = settings.rarityInclude;
  if (normal && magic && rare) {
    return include ? '' : `"!${STATIC.rarity_prefix}(${STATIC.rarity_normal}|${STATIC.rarity_magic}|${STATIC.rarity_rare})"`;
  }
  const result = [normal ? STATIC.rarity_normal : '', magic ? STATIC.rarity_magic : '', rare ? STATIC.rarity_rare : '']
    .filter((e) => e.length > 0)
    .join('|');

  const excludePrefix = include ? '' : '!';
  if (result.length === 0) return '';
  if (result.length === 1) return `"${excludePrefix}${STATIC.rarity_prefix}${result}"`;
  return `"${excludePrefix}${STATIC.rarity_prefix}(${result})"`;
}

function corruptedMapCheck(settings: MapModsSettings): string {
  if (!settings.filterCorrupted) return '';
  return settings.corruptedInclude ? STATIC.corrupted : `!${STATIC.corrupted}`;
}

function unidentifiedMap(settings: MapModsSettings): string {
  if (!settings.filterUnidentified) return '';
  return settings.unidentifiedInclude ? STATIC.unidentified : `!${STATIC.unidentified}`;
}

function optimize(str: string): string {
  return str.replaceAll('"!"', '').replaceAll('[8-9]', '[89]').replaceAll('[9-9]', '9');
}

export function generateMapModRegex(settings: MapModsSettings, data: MapModsData): string {
  const exclusions = generateBadMods(settings, data);
  const inclusions = generateGoodMods(settings, data);
  const yields = yieldQualifier(settings);
  const quality = qualityQualifier(settings);
  const rarity = addRarityRegex(settings);
  const corrupted = corruptedMapCheck(settings);
  const unidentified = unidentifiedMap(settings);

  const result = `${exclusions} ${inclusions} ${yields} ${quality} ${rarity} ${corrupted} ${unidentified}`
    .trim()
    .replaceAll(/\s{2,}/g, ' ');

  return appendResultExtras(optimize(result), settings.resultSettings);
}
