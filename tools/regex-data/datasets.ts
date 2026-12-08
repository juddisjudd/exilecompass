import type { Dataset } from './lib/context';
import { beasts } from './poe1/beasts';
import { flasks } from './poe1/flasks';
import { gems } from './poe1/gems';
import { heist } from './poe1/heist';
import { items as poe1Items } from './poe1/items';
import { jewels } from './poe1/jewels';
import { mapMods } from './poe1/maps';
import { runegrafts } from './poe1/runegrafts';
import { tattoos } from './poe1/tattoos';
import { items as poe2Items } from './poe2/items';
import { relics } from './poe2/relics';
import { tablets, waystones } from './poe2/waystones';

export const DATASETS: Record<string, Dataset> = {
  waystones,
  tablets,
  relics,
  poe2Items,
  poe1Items,
  mapMods,
  gems,
  flasks,
  jewels,
  tattoos,
  runegrafts,
  beasts,
  heist,
};
