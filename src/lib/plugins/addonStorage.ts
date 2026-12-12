// Storage keys for add-on panels' host.storage API.
//
// Every key starts with `EXILECOMPASS_ADDON_` so the Rust store routes it to
// addon-storage.json. The original layout, `EXILECOMPASS_ADDON_<id>__<key>`,
// was ambiguous: add-on `foo` with key `x__y` and add-on `foo__x` with key `y`
// produced the same string, so one add-on could read or overwrite another's
// data. The v2 layout percent-encodes both parts and separates them with `/`,
// which the encoding never emits, so every (id, key) pair maps to its own key.

import { persistGet, persistRemove, persistSet } from '#lib/persist.js';

const PREFIX = 'EXILECOMPASS_ADDON_';

// encodeURIComponent leaves `_` alone; escape it too, so a v2 key never
// contains `__`. Every legacy key does, so the two layouts cannot overlap.
const encodePart = (s: string) => encodeURIComponent(s).replace(/_/g, '%5F');

export function addonStorageKey(id: string, key: string): string {
  return `${PREFIX}v2/${encodePart(id)}/${encodePart(key)}`;
}

export function legacyAddonStorageKey(id: string, key: string): string {
  return `${PREFIX}${id}__${key}`;
}

/** Whether the legacy key for (id, key) could only have been written by this
 *  add-on, i.e. no other installed add-on has a legacy key with the same
 *  text. Only then is it safe to migrate or delete. */
export function legacyKeyIsUnambiguous(id: string, key: string, installedIds: string[]): boolean {
  const legacy = legacyAddonStorageKey(id, key);
  return !installedIds.some((other) => other !== id && legacy.startsWith(`${PREFIX}${other}__`));
}

/** Read a value, moving it from the legacy layout on first access. */
export async function addonStorageGet(
  id: string,
  key: string,
  installedIds: string[],
): Promise<string | null> {
  const value = await persistGet(addonStorageKey(id, key));
  if (value != null || !legacyKeyIsUnambiguous(id, key, installedIds)) return value;

  const legacy = legacyAddonStorageKey(id, key);
  const old = await persistGet(legacy);
  if (old == null) return null;
  await persistSet(addonStorageKey(id, key), old);
  await persistRemove(legacy);
  return old;
}

export async function addonStorageSet(
  id: string,
  key: string,
  value: string,
  installedIds: string[],
): Promise<void> {
  await persistSet(addonStorageKey(id, key), value);
  // Drop a stale legacy copy so a later remove() cannot bring it back.
  if (legacyKeyIsUnambiguous(id, key, installedIds)) await persistRemove(legacyAddonStorageKey(id, key));
}

export async function addonStorageRemove(id: string, key: string, installedIds: string[]): Promise<void> {
  await persistRemove(addonStorageKey(id, key));
  if (legacyKeyIsUnambiguous(id, key, installedIds)) await persistRemove(legacyAddonStorageKey(id, key));
}
