#!/usr/bin/env bun
// Builds the Regex tabs' data from the game files: ggpk-explorer exports both
// games' data (export.ts), each dataset module turns it into the JSON the app
// loads, and tools/regex-data.lock.json records which patches it came from.
//
//   bun run regex-data                     export from the patch CDN, then build
//   bun run regex-data --export <dir>      reuse an export (<dir>/poe1, <dir>/poe2)
//   bun run regex-data --only waystones    build some datasets only
//   bun run regex-data --check             build and compare, write nothing
//
// With GITHUB_OUTPUT set it writes `changed=true|false` and `patches=<text>`.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context, Dataset, Output } from './lib/context';
import { GameData } from './lib/gamedata';
import { Tables } from './lib/tooltip';
import { exportGames } from './export';
import { DATASETS } from './datasets';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const LOCK = join(root, 'tools/regex-data.lock.json');

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? '') : null;
};
const check = args.includes('--check');
const only = flag('--only')?.split(',').filter(Boolean) ?? null;

const exportDir = flag('--export') ?? (await exportGames(join(root, '.cache/regex-data')));
const ctx: Context = {
  poe1: { data: new GameData('poe1', join(exportDir, 'poe1/data')), tables: new Tables(join(exportDir, 'poe1/tables')) },
  poe2: { data: new GameData('poe2', join(exportDir, 'poe2/data')), tables: new Tables(join(exportDir, 'poe2/tables')) },
};

const selected: [string, Dataset][] = Object.entries(DATASETS).filter(([name]) => !only || only.includes(name));
if (only) for (const name of only) if (!(name in DATASETS)) throw new Error(`unknown dataset ${name}; have ${Object.keys(DATASETS).join(', ')}`);

const changed: string[] = [];
const notes: string[] = [];
for (const [name, build] of selected) {
  const started = performance.now();
  const outputs: Output[] = build(ctx);
  for (const out of outputs) {
    const text = out.render ? out.render(out.data) : JSON.stringify(out.data);
    const target = join(root, out.path);
    // A Windows checkout may carry CRLF where the build writes LF.
    const before = existsSync(target) ? readFileSync(target, 'utf8').replace(/\r\n/g, '\n') : null;
    if (before !== text) {
      changed.push(out.path);
      if (!check) {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, text);
      }
    }
    notes.push(...(out.notes ?? []));
  }
  console.log(`[regex-data] ${name}: ${outputs.map((o) => o.path.split('/').pop()).join(', ')} (${Math.round(performance.now() - started)} ms)`);
}

for (const n of notes) console.log(`[regex-data] note: ${n}`);

const lock = { poe1: ctx.poe1.data.version, poe2: ctx.poe2.data.version };
const lockText = JSON.stringify(lock, null, 2) + '\n';
const lockBefore = existsSync(LOCK) ? readFileSync(LOCK, 'utf8').replace(/\r\n/g, '\n') : null;
if (!only && lockBefore !== lockText) {
  changed.push('tools/regex-data.lock.json');
  if (!check) writeFileSync(LOCK, lockText);
}

console.log(changed.length ? `[regex-data] ${check ? 'would change' : 'changed'}: ${changed.join(', ')}` : '[regex-data] no changes');
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed.length > 0}\npatches=PoE1 ${lock.poe1}, PoE2 ${lock.poe2}\n`);
}
