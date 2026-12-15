// Lazy, cached loaders for the generated affix data. Mirrors poe.re's
// poe2/src/utils/loadData.ts. The JSON files live in
// static/generated/ and are served at the site root.

import { parseAffixToken } from './affix';
import type { ItemBasetype, ItemRegex, ParsedAffix, RegexResult } from './types';

export interface WaystoneAffix extends ParsedAffix {
  prefix: boolean;
}
export type TabletAffix = ParsedAffix;

type WaystoneOptions = { name: string; prefix: boolean; tags: string[] };
type TabletOptions = { prefix: boolean; tags: string[] };

let waystoneCache: Promise<WaystoneAffix[]> | null = null;
let tabletCache: Promise<TabletAffix[]> | null = null;

export function loadWaystoneAffixes(): Promise<WaystoneAffix[]> {
  if (!waystoneCache) {
    waystoneCache = fetch('/generated/Generated.Waystone.min.json')
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status} ${r.statusText} for Generated.Waystone.min.json`);
        return r.json() as Promise<RegexResult<WaystoneOptions>>;
      })
      .then((json) =>
        json.tokens
          .map((token) => ({
            ...parseAffixToken(token),
            prefix: token.options.prefix,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      )
      .catch((e) => {
        waystoneCache = null;
        throw e;
      });
  }
  return waystoneCache;
}

export function loadTabletAffixes(): Promise<TabletAffix[]> {
  if (!tabletCache) {
    tabletCache = fetch('/generated/Generated.Tablet.min.json')
      .then((r) => {
        if (!r.ok) throw new Error(`${r.status} ${r.statusText} for Generated.Tablet.min.json`);
        return r.json() as Promise<RegexResult<TabletOptions>>;
      })
      .then((json) =>
        json.tokens.map(parseAffixToken).sort((a, b) => a.name.localeCompare(b.name)),
      )
      .catch((e) => {
        tabletCache = null;
        throw e;
      });
  }
  return tabletCache;
}
function cachedJson<T>(path: string): () => Promise<T> {
  let cache: Promise<T> | null = null;
  return () => {
    if (!cache) {
      cache = fetch(path)
        .then((r) => {
          if (!r.ok) throw new Error(`${r.status} ${r.statusText} for ${path}`);
          return r.json() as Promise<T>;
        })
        .catch((e) => {
          cache = null;
          throw e;
        });
    }
    return cache;
  };
}

export const loadItemRegex = cachedJson<ItemRegex[]>('/generated/Generated.Item.min.json');
export const loadItemBasetypes = cachedJson<ItemBasetype[]>('/generated/Generated.Basetypes.Item.min.json');
