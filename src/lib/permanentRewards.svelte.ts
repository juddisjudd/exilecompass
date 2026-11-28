import { SvelteSet } from 'svelte/reactivity';

const KEY = 'PERMANENT_REWARDS_STATE_V2';
const AUTO_KEY = `${KEY}_AUTO`;

function readSet(key: string): SvelteSet<string> {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) return new SvelteSet<string>(JSON.parse(raw));
  } catch { /* ignore corrupt state */ }
  return new SvelteSet<string>();
}

// Outside the component so rewards the log watcher sees while the Rewards tab is closed are still recorded.
class PermanentRewards {
  collected = $state(new SvelteSet<string>());
  autoDetected = $state(new SvelteSet<string>());
  #loaded = false;

  load() {
    if (this.#loaded) return;
    this.#loaded = true;
    this.collected = readSet(KEY);
    this.autoDetected = readSet(AUTO_KEY);
  }

  #save() {
    window.localStorage.setItem(KEY, JSON.stringify([...this.collected]));
    window.localStorage.setItem(AUTO_KEY, JSON.stringify([...this.autoDetected]));
  }

  toggle(id: string) {
    if (this.collected.has(id)) this.collected.delete(id);
    else this.collected.add(id);
    this.#save();
  }

  resetAll() {
    this.collected = new SvelteSet<string>();
    this.autoDetected = new SvelteSet<string>();
    this.#save();
  }

  autoMark(ids: string[]) {
    let changed = false;
    for (const id of ids) {
      if (this.collected.has(id)) continue;
      this.collected.add(id);
      this.autoDetected.add(id);
      changed = true;
    }
    if (changed) this.#save();
  }
}

export const permanentRewards = new PermanentRewards();
