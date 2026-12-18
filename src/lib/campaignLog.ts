export type CampaignLogEvent =
  | { kind: 'area'; areaId: string }
  | { kind: 'dialogue'; speaker: string; text: string };

const AREA_ID_RE = /Generating level \d+ area "([^"]+)"/;
const DIALOGUE_RE = /^([^:[]{1,60}): (.+)$/;
// Player chat carries a channel sigil; NPC dialogue and system messages don't.
const CHAT_SIGIL_RE = /^[&#$%@^]/;

/** Internal area id (e.g. "1_1_2" in PoE1, "G1_2" in PoE2), the same in every client language. */
export function extractAreaId(line: string): string | null {
  return AREA_ID_RE.exec(line)?.[1] ?? null;
}

/** Text after the "[INFO Client N] " prefix, or null for any other line. */
export function infoPayload(line: string): string | null {
  return /\[INFO Client \d+\] (.*)$/.exec(line)?.[1] ?? null;
}

export function isPlayerChat(payload: string): boolean {
  return CHAT_SIGIL_RE.test(payload);
}

/** Zone loads and NPC lines in log order: a line only makes sense in the zone it was spoken in. */
export function extractCampaignEvents(lines: string[]): CampaignLogEvent[] {
  const events: CampaignLogEvent[] = [];
  for (const line of lines) {
    const areaId = extractAreaId(line);
    if (areaId) {
      events.push({ kind: 'area', areaId });
      continue;
    }
    const payload = infoPayload(line);
    if (!payload || isPlayerChat(payload)) continue;
    const m = DIALOGUE_RE.exec(payload);
    if (m) events.push({ kind: 'dialogue', speaker: m[1], text: m[2] });
  }
  return events;
}
