// Automatic campaign timer for PoE1 speedrunners — mirrors campaignTimer.svelte.ts's
// PoE2 implementation, but splits are detected from area ids rather than [SCENE]
// names: PoE1's internal area ids encode the act number directly (e.g. "1_3_town"
// is Act 3, "2_8_1" is Act 8 — acts 1–5 use a "1_" prefix and 6–10 a "2_" prefix,
// a leftover of the old two-playthrough system, but the second segment is always
// the act number), so this reuses the same "Generating level..." area-id extractor
// that auto-progress (levelingRoute.svelte.ts) already relies on, rather than
// building a separate PoE1 scene-name lookup table.

import { CampaignRunTimer, type SegmentDef } from '#lib/campaignRunTimer.svelte.js';

const SEGMENT_DEFS: ReadonlyArray<SegmentDef> = Array.from(
  { length: 10 },
  (_, i) => ({ key: `act${i + 1}`, label: `Act ${i + 1}` }),
);

const AREA_ID_ACT_RE = /^\d+_(\d+)_/;

/** Map a PoE1 area id to a campaign segment index (0–9), or null if it doesn't
 *  look like an act zone (e.g. hideout / endgame map ids). */
function areaIdToIndex(areaId: string): number | null {
  const m = AREA_ID_ACT_RE.exec(areaId);
  if (!m) return null;
  const act = parseInt(m[1], 10);
  if (act < 1 || act > 10) return null;
  return act - 1;
}

class Poe1CampaignTimer extends CampaignRunTimer {
  handleAreaId(areaId: string, timeMs: number) {
    const idx = areaIdToIndex(areaId);
    if (idx !== null) this.advanceTo(idx, timeMs);
  }
}

export const poe1CampaignTimer = new Poe1CampaignTimer(
  'EXILECOMPASS_POE1_CAMPAIGN_TIMER_V2',
  'EXILECOMPASS_POE1_CAMPAIGN_TIMER_V1',
  SEGMENT_DEFS,
);
