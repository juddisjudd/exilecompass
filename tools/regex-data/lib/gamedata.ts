// Typed access to one game's ggpk-explorer `export-data` folder.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Game = 'poe1' | 'poe2';

export interface ModStat {
  id: string;
  min: number;
  max: number;
}

export interface SpawnWeight {
  tag: string;
  weight: number;
}

export interface Mod {
  domain: string;
  generation_type: string;
  groups: string[];
  name: string;
  required_level: number;
  spawn_weights: SpawnWeight[];
  stats: ModStat[];
  text: string | null;
  type: string;
  adds_tags: string[];
  implicit_tags: string[];
  is_essence_only: boolean;
}

export interface BaseItem {
  name: string;
  item_class: string;
  domain: string;
  drop_level: number;
  implicits: string[];
  implicit_text?: string[];
  release_state: string;
  tags: string[];
  properties: Record<string, unknown>;
  inherits_from?: string;
  visual_identity?: { dds_file: string; id: string };
}

export interface ItemClass {
  category: string | null;
  category_id: string | null;
  name: string;
  influence_tags: Record<string, string> | null;
}

export interface ModsByBaseEntry {
  bases: string[];
  mods: Record<string, Record<string, Record<string, number>>>;
  conditional_mods: unknown;
}

export class GameData {
  readonly game: Game;
  readonly dir: string;
  readonly version: string;
  #cache = new Map<string, unknown>();

  constructor(game: Game, dir: string) {
    this.game = game;
    this.dir = dir;
    const versionFile = join(dir, 'version.txt');
    this.version = existsSync(versionFile) ? readFileSync(versionFile, 'utf8').trim() : 'unknown';
  }

  json<T>(name: string): T {
    let v = this.#cache.get(name);
    if (v === undefined) {
      const min = join(this.dir, `${name}.min.json`);
      const path = existsSync(min) ? min : join(this.dir, `${name}.json`);
      if (!existsSync(path)) throw new Error(`${this.game} export has no ${name}.json in ${this.dir}`);
      v = JSON.parse(readFileSync(path, 'utf8'));
      this.#cache.set(name, v);
    }
    return v as T;
  }

  get mods(): Record<string, Mod> {
    return this.json('mods');
  }

  get baseItems(): Record<string, BaseItem> {
    return this.json('base_items');
  }

  get itemClasses(): Record<string, ItemClass> {
    return this.json('item_classes');
  }

  get modsByBase(): Record<string, Record<string, ModsByBaseEntry>> {
    return this.json('mods_by_base');
  }
}

// The weight a mod spawns with on something carrying `tags`: the first of its
// spawn weights whose tag the item has decides, as in the game.
export function spawnWeight(mod: Mod, tags: Set<string>): number {
  for (const w of mod.spawn_weights) if (tags.has(w.tag)) return w.weight;
  return 0;
}

export function spawnTags(mod: Mod): string[] {
  return mod.spawn_weights.filter((w) => w.weight > 0).map((w) => w.tag.trim());
}
