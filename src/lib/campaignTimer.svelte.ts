// Automatic campaign timer for speedrunners.
//
// The player manually starts/pauses the overall run; act splits are recorded
// automatically from the clean "[Act N]" scene the game logs when entering each act.
// State lives in this shared module so it keeps tracking across UI tab
// switches (the Timer component unmounts when you leave its tab).

import { CampaignRunTimer, type SegmentDef } from '#lib/campaignRunTimer.svelte.js';

const SEGMENT_DEFS: ReadonlyArray<SegmentDef> = [
  { key: 'act1', label: 'Act 1' },
  { key: 'act2', label: 'Act 2' },
  { key: 'act3', label: 'Act 3' },
  { key: 'act4', label: 'Act 4' },
  { key: 'act5', label: 'Act 5' },
  { key: 'act6', label: 'Act 6' },
];

/** Map a [SCENE] source name to a campaign segment index, or null if it isn't a
 *  segment trigger (towns, hideouts, loading screens, specific act zones, etc.). */
function sceneToIndex(scene: string): number | null {
  const act = /^Act ([1-6])$/.exec(scene.trim());
  return act ? parseInt(act[1], 10) - 1 : null;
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
