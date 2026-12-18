# Campaign Data

Each act lives in its own JSON file (`act1.json` through `act6.json`). To fix a mistake, add a zone, or add an objective you only need to edit the relevant file — no TypeScript required.

---

## File structure

```
act1.json         Acts 1–6, the 1.0 campaign
act2.json
act3.json
act4.json
act5.json
act6.json
interlude1.json   5.1 Ogham, The Refuge      ┐ Early Access only. 1.0 removed
interlude2.json   5.2 Khari Bazaar           ┤ the Interludes, so these are
interlude3.json   5.3 Mount Kriar, The Glade ┘ kept with enabled: false.
```

To disable an act or interlude without deleting it, set `"enabled": false`.

Acts 5 and 6 were written from poe2db's 1.0 area and quest data and launch-week walkthroughs. Their area ids and dialogue lines come from a full 1.0 campaign log (Dec 2026).

---

## `areas.json` — "you are here" auto-progress

`areas.json` is a separate companion file: `{ "<zoneId or objectiveId>": "<area id>" }`, or a list of area ids. It drives the Campaign Guide's live position marker (`campaignAutoProgress.svelte.ts`), which watches the game log for `Generating level <n> area "<area id>"` and follows along. Area ids (`G1_2`, `G3_town`) are the same in every client language, and two areas that share a display name still have different ids. The file is kept out of the act files on purpose: it is log-matching plumbing, not guide content.

- **Zone id** — the area that zone stands for. Every town visit in an act maps to the same town id; the tracker works out which visit it is from the route so far.
- **Objective id** — a sub-area inside a zone (the Mausoleum inside the Cemetery), or a town step in the middle of a zone (`jny_4`).

A zone with no entry just never gets a marker from a zone change. To find an id, enter the area and look for the last `Generating level` line in Client.txt. Areas you pass through many times are listed in `HUB_AREAS` (`src/lib/campaignEdges.ts`).

---

## `dialogue.json` — objective-level "you are here"

`dialogue.json` narrows the marker from a zone down to an objective: `{ "<objectiveId>": ["Speaker: text", ...] }`, each line copied from Client.txt as it appears after the `[INFO Client N]` prefix (NPC and boss lines have no chat sigil; player chat does). When such a line shows up in the log, the marker jumps to that objective. Lines are matched on speaker plus a *prefix* of the text, case- and punctuation-insensitive, so a long line can be shortened to its first few words.

Guidelines when adding anchors:

- Prefer lines that fire *at* the objective — a boss's opening lines, the NPC's quest-accept line, the post-fight line that tells you to head back to town.
- Several lines per objective are fine and make it more robust (whichever fires first wins). Keep every line unique across the whole file.
- Avoid generic vendor/arrival barks ("Anything catch your eye?", "We've arrived.") — they repeat in many zones.
- Matching is forward-only and stays inside the current zone, so a line that replays later (on re-entering a zone, say) never drags the marker backward.
- Only league objectives should be left out: they change every league anyway.

Not every quest line reaches the log — many are voice-only — so some objectives simply can't be anchored. That's expected.

Lines can carry markup, like `<i>{Sekhema}`. The tracker removes it, so write the plain text here.

To check both files after a game patch, replay a fresh Client.txt and read where the marker moves. Add `--required` to replay it with optional objectives hidden:

```bash
bun run campaign-replay "path/to/Client.txt"
```

---

## Schema

```jsonc
{
  "number": 1,          // Act number (integer)
  "name": "ACT 1",      // Display name shown in the UI
  "zones": [ ... ]      // Ordered list of zones for this act
}
```

### Act / Interlude top-level fields

```jsonc
{
  "number": 1,          // Display order number (integer)
  "name": "ACT 1",      // Display name shown in the UI
  "enabled": true,      // false = hidden from guide without deleting data
  "temporary": false,   // true = interlude placeholder (shown with a badge); omit for normal acts
  "tips": [              // Optional. Act-level strategy notes, shown in a collapsible box
    { "text": "Push to the Red Vale weapon racks — guaranteed 2nd-tier weapon base." },
    { "text": "Conquerors of Wraeclast: bring the supply caches to Varric in town.", "league": true }
  ],
  "zones": [ ... ]
}
```

### Zone

```jsonc
{
  "id": "act1_clearfell",   // Unique snake_case ID — never reuse across acts
  "name": "Clearfell",      // Display name shown in the UI
  "objectives": [ ... ]     // Ordered list of objectives for this zone
}
```

### Objective

```jsonc
{
  "id": "clf_1",                        // Unique ID within the file (used to track checkbox state)
  "text": "Kill Beira of the Rotten Pack",  // Main objective text (required)
  "optional": true,                     // Omit or false for required objectives
  "league": true,                       // Tied to the current league mechanic — see below
  "reward": "Permanent 10% Cold Resistance", // Short reward label shown as a badge (omit if none)
  "notes": [                            // Extra tips shown below the objective (omit if none)
    "Always north/northeast of waypoint",
    "Mud burrow and worm boss can be skipped"
  ]
}
```

All fields except `id` and `text` are optional — leave them out rather than setting them to `null` or `""`.

### League-mechanic content

`"league": true` marks an objective as tied to the *current* league mechanic (e.g. 1.0's Varric
supply caches) rather than the permanent campaign — content that's genuinely useful now but likely
to change or vanish next league. It always implies `optional: true`: don't set `optional: false` on a
league-tagged objective, since the guide's "required to finish the act" math assumes league content is
never mandatory. The in-app filter lets players hide league content once it goes stale; tag generously
rather than leaving stale content indistinguishable from the permanent route next time the league mechanic changes.

---

## ID naming conventions

| Scope | Convention | Example |
|-------|-----------|---------|
| Zone  | `act{N}_{shortname}` | `act2_halani` |
| Objective | `{zone_abbrev}_{n}` | `hlg_1`, `hlg_2` |

IDs are stored in `localStorage` to track which checkboxes are checked. **Never change an existing ID** — doing so will silently lose users' progress for that objective. Only add new IDs or leave existing ones alone.

---

## How to contribute

1. Find the act file you want to edit (e.g. `act2.json` for Act 2 changes).
2. Make your edit — add/fix zones or objectives following the schema above.
3. Make sure your JSON is valid (paste it into [jsonlint.com](https://jsonlint.com) if unsure).
4. Open a PR with a short description of what you changed and why.

No build step needed — the app imports these files directly.
