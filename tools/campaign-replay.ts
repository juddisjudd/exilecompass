// Replays a Client.txt through the PoE2 campaign tracker: bun run campaign-replay <Client.txt> [--required]
import { readFileSync } from 'node:fs';
import { CAMPAIGN_DATA } from '../src/lib/campaign';
import { buildEdges, enterArea, hearLine, startAt } from '../src/lib/campaignEdges';
import { extractCampaignEvents } from '../src/lib/campaignLog';

const path = process.argv[2];
if (!path) throw new Error('usage: bun run campaign-replay <Client.txt> [--required]');
const requiredOnly = process.argv.includes('--required');

const edges = buildEdges((o) => !requiredOnly || !o.optional);
const lines = readFileSync(path, 'utf8').split(/\r?\n/);
let state = startAt(CAMPAIGN_DATA[0].zones[0].id);
let area = '';

for (const line of lines) {
  for (const event of extractCampaignEvents([line])) {
    const before = state.at;
    if (event.kind === 'area') {
      state = enterArea(edges, state, event.areaId);
      const moved = state.at !== before;
      if (moved || event.areaId !== area) {
        console.log(`${line.slice(5, 19)}  ${event.areaId.padEnd(24)} ${moved ? '->' : '  '} ${state.at}`);
      }
      area = event.areaId;
    } else {
      state = hearLine(edges, state, event.speaker, event.text);
      if (state.at !== before) {
        console.log(`${line.slice(5, 19)}    "${`${event.speaker}: ${event.text}`.slice(0, 60)}" -> ${state.at}`);
      }
    }
  }
}
