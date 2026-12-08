import type { GameData } from './gamedata';
import type { Tables } from './tooltip';

export interface GameContext {
  data: GameData;
  tables: Tables;
}

export interface Context {
  poe1: GameContext;
  poe2: GameContext;
}

export interface Output {
  // Repo-relative path the dataset is written to.
  path: string;
  data: unknown;
  // Turns the data into file text; JSON.stringify when absent.
  render?: (data: unknown) => string;
  // Unsolved targets and other things a human should look at.
  notes?: string[];
}

export type Dataset = (ctx: Context) => Output[];

export function fail(name: string, what: string): never {
  throw new Error(`[regex-data] ${name}: ${what}`);
}

export function expectList(name: string, arr: unknown, min: number): void {
  if (!Array.isArray(arr) || arr.length < min) fail(name, `expected at least ${min} entries, got ${Array.isArray(arr) ? arr.length : typeof arr}`);
}
