// Automatic campaign timer for speedrunners.
//
// The player manually starts/pauses the overall run; act and interlude splits are
// recorded automatically by watching the game's [SCENE] Set Source log lines:
//   - Acts: the game emits a clean "[Act N]" scene when entering each act.
//   - Interludes: there is no act marker, so we detect them by zone membership.
// State lives in this shared module so it keeps tracking across UI tab
// switches (the Timer component unmounts when you leave its tab).

import { CampaignRunTimer, type SegmentDef } from '#lib/campaignRunTimer.svelte.js';

const SEGMENT_DEFS: ReadonlyArray<SegmentDef> = [
  { key: 'act1', label: 'Act 1' },
  { key: 'act2', label: 'Act 2' },
  { key: 'act3', label: 'Act 3' },
  { key: 'act4', label: 'Act 4' },
  { key: 'int1', label: 'Curse of Holten' },
  { key: 'int2', label: 'The Stolen Barya' },
  { key: 'int3', label: "Doryani's Contingency" },
];

// Interlude zones (from the [SCENE] log) → segment index. Acts use the "[Act N]"
// marker instead, so they aren't listed here.
const INTERLUDE_ZONES: Record<number, ReadonlySet<string>> = {
  4: new Set([
    'The Refuge', 'Scorched Farmlands', 'Stones of Serle', 'The Blackwood',
    'Holten', 'Wolvenhold', 'Holten Estate',
  ]),
  5: new Set([
    'The Khari Bazaar', 'The Khari Crossing', 'Pools of Khatal', 'The Galai Gates',
    'Sel Khari Sanctuary', 'Qimah', 'Qimah Reservoir',
  ]),
  6: new Set([
    'The Glade', 'Ashen Forest', 'Kriar Village', 'Glacial Tarn', 'Kriar Peaks',
    'Howling Caves', 'Lightless Passage', 'Etched Ravine', 'The Cuachic Vault',
  ]),
};

/** Map a [SCENE] source name to a campaign segment index, or null if it isn't a
 *  segment trigger (towns, hideouts, loading screens, specific act zones, etc.). */
function sceneToIndex(scene: string): number | null {
  const s = scene.trim();
  const act = /^Act ([1-4])$/.exec(s);
  if (act) return parseInt(act[1], 10) - 1; // 0–3
  for (const idx of [4, 5, 6]) {
    if (INTERLUDE_ZONES[idx].has(s)) return idx;
  }
  return null;
}

class CampaignTimer extends CampaignRunTimer {
  handleScene(scene: string, timeMs: number) {
    const idx = sceneToIndex(scene);
    if (idx !== null) this.advanceTo(idx, timeMs);
  }
}

export const campaignTimer = new CampaignTimer(
  'EXILECOMPASS_CAMPAIGN_TIMER_V2',
  'EXILECOMPASS_CAMPAIGN_TIMER_V1',
  SEGMENT_DEFS,
);