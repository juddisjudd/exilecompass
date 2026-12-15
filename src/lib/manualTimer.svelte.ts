// Manual stopwatch behind the Timer tab's "Manual" mode, plus which of the
// two timer modes is active. Both live here rather than inside
// SpeedrunTimer.svelte because voice commands (+page.svelte) need to drive
// them, and a component-local $state can't be reached from outside.

import { persistGet, persistSet, persistRemove } from './persist';

export type ManualTimerState = 'idle' | 'running' | 'paused';
export type TimerMode = 'manual' | 'campaign';

const MODE_KEY = 'EXILECOMPASS_TIMER_MODE_V1';
const STATE_KEY = 'EXILECOMPASS_MANUAL_TIMER_V1';

export interface ManualSplit {
  label: string;
  elapsed: number;
  delta: number;
}

// PoE1 has 10 acts, PoE2 6 — sized to the longer campaign;
// falls back to "Split N" once labels run out.
const DEFAULT_LABELS = Array.from({ length: 10 }, (_, i) => `Act ${i + 1}`);

interface PersistShape {
  state: ManualTimerState;
  accumulated: number;
  since: number | null;
  splits: ManualSplit[];
}

class ManualTimer {
  state = $state<ManualTimerState>('idle');
  splits = $state<ManualSplit[]>([]);

  /** Accumulated time from previous run/pause cycles. */
  #accumulated = $state(0);
  /** Date.now() when the current running stretch began; null while stopped. */
  #since = $state<number | null>(null);
  #loadPromise: Promise<void> | null = null;

  load(): Promise<void> {
    this.#loadPromise ??= (async () => {
      try {
        const raw = await persistGet(STATE_KEY);
        if (!raw) return;
        const d = JSON.parse(raw) as PersistShape;
        if (d.state !== 'running' && d.state !== 'paused') return;
        const since = d.state === 'running' && typeof d.since === 'number' ? d.since : null;
        this.state = since === null ? 'paused' : 'running';
        this.#since = since;
        this.#accumulated = typeof d.accumulated === 'number' ? d.accumulated : 0;
        this.splits = Array.isArray(d.splits) ? d.splits : [];
      } catch { /* ignore corrupt state */ }
    })();
    return this.#loadPromise;
  }

  #save() {
    const data: PersistShape = {
      state: this.state,
      accumulated: this.#accumulated,
      since: this.#since,
      splits: this.splits,
    };
    void persistSet(STATE_KEY, JSON.stringify(data));
  }

  elapsedAt(now: number): number {
    return this.#since === null ? this.#accumulated : this.#accumulated + (now - this.#since);
  }

  get elapsed(): number {
    return this.elapsedAt(Date.now());
  }

  get running(): boolean {
    return this.state === 'running';
  }

  start() {
    if (this.state === 'running') return;
    this.#since = Date.now();
    this.state = 'running';
    this.#save();
  }

  pause() {
    if (this.state !== 'running') return;
    this.#accumulated = this.elapsed;
    this.#since = null;
    this.state = 'paused';
    this.#save();
  }

  toggle() {
    if (this.state === 'running') this.pause();
    else this.start();
  }

  /** Record a split at the current elapsed time. No-op unless running. */
  split(): ManualSplit | null {
    if (this.state !== 'running') return null;
    const elapsed = this.elapsed;
    const prev = this.splits.length > 0 ? this.splits[this.splits.length - 1].elapsed : 0;
    const label = DEFAULT_LABELS[this.splits.length] ?? `Split ${this.splits.length + 1}`;
    const entry = { label, elapsed, delta: elapsed - prev };
    this.splits = [...this.splits, entry];
    this.#save();
    return entry;
  }

  reset() {
    this.state = 'idle';
    this.#accumulated = 0;
    this.#since = null;
    this.splits = [];
    void persistRemove(STATE_KEY);
  }
}

export const manualTimer = new ManualTimer();

class TimerModeStore {
  current = $state<TimerMode>('manual');
  #loadPromise: Promise<void> | null = null;
  #userSet = false;

  load(): Promise<void> {
    this.#loadPromise ??= (async () => {
      const saved = await persistGet(MODE_KEY);
      if (!this.#userSet && (saved === 'manual' || saved === 'campaign')) this.current = saved;
    })();
    return this.#loadPromise;
  }

  set(mode: TimerMode) {
    this.#userSet = true;
    this.current = mode;
    void persistSet(MODE_KEY, mode);
  }
}

export const timerMode = new TimerModeStore();
