// Runs ggpk-explorer (https://github.com/juddisjudd/ggpk-explorer) against the
// live patch on GGG's CDN for both games, so no game install is needed. The
// binary comes from GGPK_EXPLORER, else `ggpk-explorer` on PATH. Its dat
// schema comes from GGPK_SCHEMA, else the one the ggpk-explorer app keeps.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const MODULES = {
  poe1: ['mods', 'base_items', 'item_classes', 'mods_by_base', 'skill_gems', 'skills', 'gem_tags', 'uniques', 'tattoos', 'monsters'],
  poe2: ['mods', 'base_items', 'item_classes', 'mods_by_base'],
};

const TABLES = {
  poe1: [
    'ClientStrings',
    'Words',
    'InfluenceTags',
    'BestiaryCapturableMonsters',
    'BestiaryRecipes',
    'BestiaryRecipeComponent',
    'BestiaryFamilies',
    'BestiaryGroups',
    'BestiaryGenus',
    'BestiaryRecipeCategories',
    'MonsterVarieties',
    'HeistJobs',
    'HeistObjectives',
    'HeistObjectiveValueDescriptions',
    'HeistQuestContracts',
  ],
  poe2: ['ClientStrings', 'Words'],
};

export async function exportGames(dir: string): Promise<string> {
  const bin = process.env.GGPK_EXPLORER || 'ggpk-explorer';
  const schema = process.env.GGPK_SCHEMA ? ['--schema', resolve(process.env.GGPK_SCHEMA)] : [];
  // Without %APPDATA% (Linux) ggpk-explorer keeps its caches in the working folder.
  const home = join(dir, 'ggpk-explorer');
  mkdirSync(home, { recursive: true });
  for (const game of ['poe1', 'poe2'] as const) {
    const data = join(dir, game, 'data');
    const tables = join(dir, game, 'tables');
    rmSync(join(dir, game), { recursive: true, force: true });
    mkdirSync(data, { recursive: true });
    mkdirSync(tables, { recursive: true });
    const run = (...argv: string[]) => {
      console.log(`[regex-data] ${bin} ${argv.join(' ')}`);
      return execFileSync(bin, [...argv, ...schema], { cwd: home, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
    };
    const log = run('export-data', '--cdn', `--${game}`, '--flat', '--only', MODULES[game].join(','), '-o', data);
    // A flat export writes no version.txt, so take the patch from the CLI's log.
    const patch = /Using patch CDN version (\S+)/.exec(log)?.[1];
    if (!patch) throw new Error(`[regex-data] ggpk-explorer did not say which ${game} patch it exported`);
    writeFileSync(join(data, 'version.txt'), `${patch}\n`);
    run('export-tables', '--cdn', `--${game}`, '--flat', '--only', TABLES[game].join(','), '-o', tables);
  }
  return dir;
}
