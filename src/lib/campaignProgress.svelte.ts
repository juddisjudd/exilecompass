// Shared campaign objective-completion state.
//
// Lives outside the CampaignGuide component so global hotkeys can mark objectives
// off while the game (not the overlay) is focused, and so the state survives the
// component unmounting when you switch tabs. Persisted to localStorage.

import { SvelteSet } from 'svelte/reactivity';
import { CAMPAIGN_DATA, type CampaignObjective } from '#lib/campaign.js';

const KEY = 'EXILECOMPASS_CAMPAIGN_PROGRESS_V1';
const LEGACY_KEY = 'CAMPAIGN_GUIDE_STATE_V1'; // older combined state (expanded + completed)

const SHOW_LEAGUE_KEY = 'EXILECOMPASS_CAMPAIGN_SHOW_LEAGUE_V1';
const SHOW_OPTIONAL_KEY = 'EXILECOMPASS_CAMPAIGN_SHOW_OPTIONAL_V1';

// Flat, ordered list of every objective — drives the "complete next" /
// "undo last" hotkeys. Whatever the guide currently shows is what gets walked.
const ORDERED: CampaignObjective[] = CAMPAIGN_DATA.flatMap((act) => act.zones.flatMap((zone) => zone.objectives));

class CampaignProgress {
  completed = $state(new SvelteSet<string>());
  showLeague = $state(true);
  showOptional = $state(true);
  #loaded = false;

  /** League objectives follow the League Mechs toggle, other optional ones the Optional toggle. */
  isVisible = (o: { optional?: boolean; league?: boolean }): boolean =>
    o.league ? this.showLeague : !o.optional || this.showOptional;

  setShowLeague(value: boolean) {
    this.showLeague = value;
    window.localStorage.setItem(SHOW_LEAGUE_KEY, String(value));
  }

  setShowOptional(value: boolean) {
    this.showOptional = value;
    window.localStorage.setItem(SHOW_OPTIONAL_KEY, String(value));
  }

  load() {
    if (this.#loaded) return;
    this.#loaded = true;
    this.showLeague = window.localStorage.getItem(SHOW_LEAGUE_KEY) !== 'false';
    this.showOptional = window.localStorage.getItem(SHOW_OPTIONAL_KEY) !== 'false';
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) {
        this.completed = new SvelteSet<string>(JSON.parse(raw));
        return;
      }
      // Migrate completion out of the older combined CampaignGuide state.
      const legacy = window.localStorage.getItem(LEGACY_KEY);
      if (legacy) {
        const parsed = JSON.parse(legacy);
        if (Array.isArray(parsed?.completedObjectives)) {
          this.completed = new SvelteSet<string>(parsed.completedObjectives);
          this.#save();
        }
      }
    } catch { /* ignore corrupt state */ }
  }

  #save() {
    window.localStorage.setItem(KEY, JSON.stringify([...this.completed]));
  }

  has(id: string): boolean {
    return this.completed.has(id);
  }

  toggle(id: string) {
    if (this.completed.has(id)) this.completed.delete(id);
    else this.completed.add(id);
    this.#save();
  }

  resetAll() {
    this.completed = new SvelteSet<string>();
    this.#save();
  }

  /** Mark every given objective id complete or clear them all — used to check
   *  off (or un-check) a whole act at once. */
  setMany(ids: string[], done: boolean) {
    for (const id of ids) {
      if (done) this.completed.add(id);
      else this.completed.delete(id);
    }
    this.#save();
  }

  /** Id of the objective `completeNext()` would mark next, without marking it. */
  peekNext(): string | null {
    for (const o of ORDERED) {
      if (!this.isVisible(o)) continue;
      if (!this.completed.has(o.id)) return o.id;
    }
    return null;
  }

  /** Mark the next incomplete visible objective done. Returns its id, or null
   *  if the walked path is already complete. */
  completeNext(): string | null {
    for (const o of ORDERED) {
      if (!this.isVisible(o)) continue;
      if (!this.completed.has(o.id)) {
        this.completed.add(o.id);
        this.#save();
        return o.id;
      }
    }
    return null;
  }

  /** Un-mark the last completed visible objective (inverse of completeNext). */
  undoLast(): string | null {
    for (let i = ORDERED.length - 1; i >= 0; i--) {
      const o = ORDERED[i];
      if (!this.isVisible(o)) continue;
      if (this.completed.has(o.id)) {
        this.completed.delete(o.id);
        this.#save();
        return o.id;
      }
    }
    return null;
  }
}

export const campaignProgress = new CampaignProgress();
