// Automatic campaign timer for speedrunners.
//
// The player manually starts/pauses the overall run; act splits are recorded
// automatically from the first area of each act.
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

/** Segment index of an act area ("G3_town" is Act 3), or null for hideouts, league areas and endgame. */
function areaIdToIndex(areaId: string): number | null {
  const act = /^G([1-6])_/.exec(areaId);
  return act ? parseInt(act[1], 10) - 1 : null;
}

class CampaignTimer extends CampaignRunTimer {
  handleAreaId(areaId: string, timeMs: number) {
    const idx = areaIdToIndex(areaId);
    if (idx !== null) this.advanceTo(idx, timeMs);
  }
}

export const campaignTimer = new CampaignTimer(
  'EXILECOMPASS_CAMPAIGN_TIMER_V2',
  'EXILECOMPASS_CAMPAIGN_TIMER_V1',
  SEGMENT_DEFS,
);
