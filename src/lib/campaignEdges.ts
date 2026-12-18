// Rune-free, so `bun run campaign-replay <Client.txt>` can drive it with a whole log.

import { CAMPAIGN_DATA, type CampaignObjective } from './campaign';
import AREAS from './data/campaign/areas.json';
import DIALOGUE from './data/campaign/dialogue.json';

interface EdgeBase {
  act: number;
  zoneId: string;
  /** Null when the edge stands for the whole zone. */
  objectiveId: string | null;
  /** Place of the zone in the guide, counted across all acts. */
  order: number;
  /** Optional content and Trials: followed, but never the point the route resumes from. */
  side: boolean;
}

export type CampaignEdge = EdgeBase &
  ({ kind: 'area'; areas: string[] } | { kind: 'dialogue'; speaker: string; text: string });

interface ActProgress {
  /** Where the route resumes after a detour to an earlier zone. */
  at: string;
  visited: string[];
}

export interface TrackerState {
  /** Zone or objective id. */
  at: string;
  /** Last guide area entered, so a respawn, relog or hideout trip is not a new arrival. */
  area: string | null;
  acts: Record<string, ActProgress>;
}

const AREA_MAP: Record<string, string | string[]> = AREAS;
const DIALOGUE_MAP: Record<string, string[]> = DIALOGUE;

/** Visited many times per act, so what they mean depends on the route so far. */
const HUB_AREAS = new Set(['G1_town', 'G2_town', 'G3_town', 'G4_town', 'G5_town', 'G6_town', 'G6_1']);

const TRIALS = new Set(['act2_trial', 'act3_trial']);

/** Played in any order, and all needed before the hub after them moves on. */
const OPEN_ORDER = new Set(['act6_asala', 'act6_doryani', 'act6_tavakai']);

const ZONE_ORDER = new Map<string, number>();
CAMPAIGN_DATA.flatMap((a) => a.zones).forEach((zone, i) => {
  ZONE_ORDER.set(zone.id, i);
  for (const obj of zone.objectives) ZONE_ORDER.set(obj.id, i);
});

export function normalizeDialogue(s: string): string {
  return s
    .replace(/<[^<>]*>\{|\}/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function buildEdges(isVisible: (o: CampaignObjective) => boolean = () => true): CampaignEdge[] {
  const edges: CampaignEdge[] = [];
  const addArea = (base: EdgeBase) => {
    const areas = AREA_MAP[base.objectiveId ?? base.zoneId];
    if (areas) edges.push({ ...base, kind: 'area', areas: [areas].flat() });
  };
  for (const act of CAMPAIGN_DATA) {
    for (const zone of act.zones) {
      const objectives = zone.objectives.filter(isVisible);
      if (objectives.length === 0) continue;
      const base: EdgeBase = {
        act: act.number,
        zoneId: zone.id,
        objectiveId: null,
        order: ZONE_ORDER.get(zone.id) ?? 0,
        side: TRIALS.has(zone.id) || zone.objectives.every((o) => o.optional),
      };
      addArea(base);
      for (const obj of objectives) {
        const objBase = { ...base, objectiveId: obj.id, side: base.side || !!obj.optional };
        addArea(objBase);
        for (const line of DIALOGUE_MAP[obj.id] ?? []) {
          const split = line.indexOf(': ');
          edges.push({
            ...objBase,
            kind: 'dialogue',
            speaker: normalizeDialogue(line.slice(0, split)),
            text: normalizeDialogue(line.slice(split + 2)),
          });
        }
      }
    }
  }
  return edges;
}

function keyOf(e: CampaignEdge): string {
  return e.objectiveId ?? e.zoneId;
}

/** Index of a saved id, or of the closest earlier zone when it is hidden or gone. */
export function resolveEdge(edges: CampaignEdge[], id: string): number {
  const exact = edges.findIndex((e) => keyOf(e) === id);
  if (exact >= 0) return exact;
  const order = ZONE_ORDER.get(id) ?? 0;
  const sameZone = edges.findIndex((e) => e.order === order);
  if (sameZone >= 0) return sameZone;
  return Math.max(0, edges.findLastIndex((e) => e.order < order && e.objectiveId === null));
}

export function startAt(id: string): TrackerState {
  for (const act of CAMPAIGN_DATA) {
    const zone = act.zones.find((z) => z.id === id || z.objectives.some((o) => o.id === id));
    if (zone) return { at: id, area: null, acts: { [act.number]: { at: id, visited: [zone.id, id] } } };
  }
  return startAt(CAMPAIGN_DATA[0].zones[0].id);
}

function hasArea(e: CampaignEdge, area: string): boolean {
  return e.kind === 'area' && e.areas.includes(area);
}

/** The hub visit that follows `from`, unless a required zone still comes first. */
function nextHub(edges: CampaignEdge[], from: number, area: string, visited: Set<string>): number | null {
  const { act, zoneId } = edges[from];
  const start = OPEN_ORDER.has(zoneId) ? edges.findIndex((e) => OPEN_ORDER.has(e.zoneId)) : from + 1;
  for (let i = start; i < edges.length && edges[i].act === act; i++) {
    const e = edges[i];
    if (e.kind !== 'area') continue;
    if (hasArea(e, area)) {
      if (e.objectiveId === null || e.zoneId === zoneId || visited.has(e.zoneId)) return i;
      continue;
    }
    const passable = e.side || e.objectiveId !== null || (OPEN_ORDER.has(e.zoneId) && visited.has(e.zoneId));
    if (!passable) return null;
  }
  return null;
}

function hubTarget(edges: CampaignEdge[], state: TrackerState, act: number, area: string): number | null {
  const progress = state.acts[act];
  if (!progress) return edges.findIndex((e) => hasArea(e, area));

  const here = resolveEdge(edges, state.at);
  const resume = resolveEdge(edges, progress.at);
  const visited = new Set(progress.visited);
  const inAct = edges[here].act === act;

  if (inAct) {
    const next = nextHub(edges, here, area, visited);
    if (next !== null && !visited.has(keyOf(edges[next]))) return next;
  }
  const away = !inAct || edges[here].zoneId !== edges[resume].zoneId;
  const resumesHere = edges.some(
    (e) =>
      hasArea(e, area) &&
      e.zoneId === edges[resume].zoneId &&
      (e.objectiveId === null || e.objectiveId === edges[resume].objectiveId),
  );
  if (away && resumesHere) return resume;

  const next = nextHub(edges, resume, area, visited);
  if (next !== null && !edges[next].side) return next;
  const onSideTrip = inAct && edges[here].side && here > resume;
  return away && !onSideTrip ? resume : null;
}

function zoneTarget(edges: CampaignEdge[], state: TrackerState, act: number, area: string): number | null {
  const matches = edges.flatMap((e, i) => (hasArea(e, area) ? [i] : []));
  const hereIndex = resolveEdge(edges, state.at);
  const here = edges[hereIndex];
  const progress = state.acts[act];

  const inZone = matches.filter((i) => edges[i].zoneId === here.zoneId);
  if (inZone.length > 0) {
    // Going back is fine between two sub-areas, not from an objective reached by dialogue.
    const subArea = inZone.find((i) => edges[i].objectiveId !== null && (i > hereIndex || here.kind === 'area'));
    return subArea ?? (progress?.visited.includes(here.zoneId) ? null : inZone[0]);
  }

  if (here.act !== act && !progress) return matches[0];
  const from = here.act === act ? here.order : edges[resolveEdge(edges, progress.at)].order;
  const distance = (i: number) => Math.abs(edges[i].order - from) - (edges[i].order > from ? 0.5 : 0);
  const nearest = matches.reduce((best, i) => (distance(i) < distance(best) ? i : best));

  // "Return to X" steps wait until the route in between is done.
  const behind = matches.findLast((i) => edges[i].order < from && progress?.visited.includes(keyOf(edges[i])));
  const tooEarly = edges.some(
    (e) =>
      e.order > from &&
      e.order < edges[nearest].order &&
      e.kind === 'area' &&
      e.objectiveId === null &&
      !e.side &&
      !e.areas.some((a) => HUB_AREAS.has(a)) &&
      !progress?.visited.includes(e.zoneId),
  );
  return tooEarly && behind !== undefined ? behind : nearest;
}

function moveTo(edges: CampaignEdge[], state: TrackerState, target: number, area: string): TrackerState {
  const e = edges[target];
  const id = keyOf(e);
  const progress = state.acts[e.act];
  let at = progress?.at ?? id;
  let visited = progress?.visited ?? [];

  if (progress && !e.side) {
    const here = resolveEdge(edges, state.at);
    const resume = resolveEdge(edges, progress.at);
    const revisit = visited.includes(id) && target < resume;
    const detouring = edges[here].act === e.act && edges[here].zoneId !== edges[resume].zoneId;
    if (!revisit) {
      at = id;
    } else if (detouring && here < target) {
      // Two revisits in guide order are another run through the act, not a detour.
      at = id;
      visited = visited.filter((v) => resolveEdge(edges, v) <= target);
    }
  }
  if (!visited.includes(id)) visited = [...visited, id];
  return { at: id, area, acts: { ...state.acts, [e.act]: { at, visited } } };
}

/** A zone load ("Generating level ... area"). Returns the same state when the area is not in the guide. */
export function enterArea(edges: CampaignEdge[], state: TrackerState, area: string): TrackerState {
  const first = edges.findIndex((e) => hasArea(e, area));
  if (first < 0 || area === state.area) return state;
  if (first === 0) return { ...startAt(keyOf(edges[0])), area };

  const { act } = edges[first];
  const target = HUB_AREAS.has(area) ? hubTarget(edges, state, act, area) : zoneTarget(edges, state, act, area);
  return target === null ? { ...state, area } : moveTo(edges, state, target, area);
}

/** Forward-only and within the current zone: barks replay on every approach. */
export function hearLine(edges: CampaignEdge[], state: TrackerState, speaker: string, text: string): TrackerState {
  const here = resolveEdge(edges, state.at);
  const sp = normalizeDialogue(speaker);
  const tx = normalizeDialogue(text);
  for (let i = here + 1; i < edges.length; i++) {
    const e = edges[i];
    if (e.kind === 'area') {
      if (e.objectiveId === null) break;
      continue;
    }
    if (e.speaker !== sp || !tx.startsWith(e.text)) continue;
    const id = keyOf(e);
    if (id === state.at) return state;
    const progress = state.acts[e.act] ?? { at: id, visited: [] };
    return { ...state, at: id, acts: { ...state.acts, [e.act]: { ...progress, at: e.side ? progress.at : id } } };
  }
  return state;
}

/** Manual jump: the route resumes from here, and later zones count as not visited yet. */
export function jumpTo(edges: CampaignEdge[], state: TrackerState, id: string): TrackerState {
  const target = resolveEdge(edges, id);
  const { act, zoneId } = edges[target];
  const earlier = (state.acts[act]?.visited ?? []).filter((v) => resolveEdge(edges, v) < target);
  return { ...state, at: id, acts: { ...state.acts, [act]: { at: id, visited: [...new Set([...earlier, zoneId, id])] } } };
}
