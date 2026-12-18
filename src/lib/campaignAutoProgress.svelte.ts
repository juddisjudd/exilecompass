// "You are here" position for the PoE2 Campaign Guide. Lives outside the
// component so it tracks across tab switches. Position only — never touches
// objective completion (campaignProgress.svelte.ts).

import { CAMPAIGN_DATA } from '#lib/campaign.js';
import { campaignProgress } from '#lib/campaignProgress.svelte.js';
import { buildEdges, enterArea, hearLine, jumpTo, resolveEdge, startAt, type TrackerState } from './campaignEdges';
import type { CampaignLogEvent } from './campaignLog';

const STATE_KEY = 'EXILECOMPASS_CAMPAIGN_AUTO_PROGRESS_POS_V3';
const LEGACY_POS_KEY = 'EXILECOMPASS_CAMPAIGN_AUTO_PROGRESS_POS_V2';
const LEGACY_EDGE_KEY = 'EXILECOMPASS_CAMPAIGN_AUTO_PROGRESS_EDGE_V1';
const ENABLED_KEY = 'EXILECOMPASS_CAMPAIGN_AUTO_PROGRESS_ENABLED_V1';

const START = CAMPAIGN_DATA[0].zones[0].id;

let _tracker = $state.raw<TrackerState>(startAt(START));
let _enabled = $state(true);
let _loaded = false;

// Only what the guide shows: a marker on a hidden zone would just disappear.
const edges = $derived(buildEdges(campaignProgress.isVisible));
const active = $derived(edges[resolveEdge(edges, _tracker.at)]);
const followable = $derived(new Set(edges.flatMap((e) => [e.zoneId, e.objectiveId])));

function readSaved(): TrackerState {
  try {
    const saved = JSON.parse(window.localStorage.getItem(STATE_KEY) ?? 'null');
    if (typeof saved?.at === 'string' && saved.acts) return saved;
    const legacy = JSON.parse(window.localStorage.getItem(LEGACY_POS_KEY) ?? 'null');
    return startAt(legacy?.objectiveId ?? legacy?.zoneId ?? START);
  } catch {
    return startAt(START);
  }
}

/** Idempotent — safe to call on every game-mode switch. */
export function load() {
  if (_loaded) return;
  _loaded = true;
  setTracker(readSaved());
  window.localStorage.removeItem(LEGACY_POS_KEY);
  window.localStorage.removeItem(LEGACY_EDGE_KEY);
  const savedEnabled = window.localStorage.getItem(ENABLED_KEY);
  if (savedEnabled !== null) _enabled = savedEnabled === 'true';
}

function setTracker(next: TrackerState) {
  _tracker = next;
  try {
    window.localStorage.setItem(STATE_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

export function handleLogEvents(events: CampaignLogEvent[]) {
  if (!_enabled) return;
  const visible = edges;
  let next = _tracker;
  for (const e of events) {
    next = e.kind === 'area' ? enterArea(visible, next, e.areaId) : hearLine(visible, next, e.speaker, e.text);
  }
  if (next !== _tracker) setTracker(next);
}

/** @param id Zone or objective id. */
export function jumpToStep(id: string) {
  setTracker(jumpTo(edges, _tracker, id));
}

export function reset() {
  setTracker(startAt(START));
}

export function setEnabled(value: boolean) {
  _enabled = value;
  try {
    window.localStorage.setItem(ENABLED_KEY, String(value));
  } catch {
    /* ignore */
  }
}

export const campaignAutoProgress = {
  get enabled() {
    return _enabled;
  },
  get activeZoneId(): string {
    return active.zoneId;
  },
  /** Null when only the zone is known. */
  get activeObjectiveId(): string | null {
    return active.objectiveId;
  },
  /** Whether the marker can land on this zone or objective. */
  canFollow(id: string): boolean {
    return followable.has(id);
  },
};
