// Run clock for both games' campaign timers: paused time is left out, and only reset() discards a run.

import { persistGet, persistSet, persistRemove } from '#lib/persist.js';

export type RunState = 'idle' | 'running' | 'paused';

export interface CampaignSegment {
  key: string;
  label: string;
  start: number | null; // run time, ms
  end: number | null;   // run time, ms
}

export interface SegmentDef {
  key: string;
  label: string;
}

interface SavedSegment {
  start: number | null;
  end: number | null;
}

interface PersistShape {
  state: RunState;
  accumulated: number;
  since: number | null;
  currentIndex: number;
  segments: SavedSegment[];
}

interface LegacyShape {
  running: boolean;
  startMs: number | null;
  stopMs: number | null;
  currentIndex: number;
  segments: SavedSegment[];
}

// V1 stored epoch times and had no pause: Stop closed the run's active segment.
function fromLegacy(d: LegacyShape): PersistShape | null {
  if (typeof d.startMs !== 'number' || !Array.isArray(d.segments)) return null;
  const startMs = d.startMs;
  const toRun = (t: number | null) => (typeof t === 'number' ? t - startMs : null);
  return {
    state: d.running ? 'running' : 'paused',
    accumulated: d.running ? 0 : (d.stopMs ?? startMs) - startMs,
    since: d.running ? startMs : null,
    currentIndex: d.currentIndex,
    segments: d.segments.map((s, i) => ({
      start: toRun(s.start),
      end: !d.running && i === d.currentIndex ? null : toRun(s.end),
    })),
  };
}

export class CampaignRunTimer {
  state = $state<RunState>('idle');
  currentIndex = $state(-1);
  segments = $state<CampaignSegment[]>([]);
  #accumulated = $state(0);
  #since = $state<number | null>(null);
  #key: string;
  #legacyKey: string;
  #defs: ReadonlyArray<SegmentDef>;
  #loadPromise: Promise<void> | null = null;

  constructor(key: string, legacyKey: string, defs: ReadonlyArray<SegmentDef>) {
    this.#key = key;
    this.#legacyKey = legacyKey;
    this.#defs = defs;
    this.segments = this.#freshSegments();
  }

  get running(): boolean {
    return this.state === 'running';
  }

  elapsedAt(now: number): number {
    return this.#since === null ? this.#accumulated : this.#accumulated + (now - this.#since);
  }

  get elapsed(): number {
    return this.elapsedAt(Date.now());
  }

  segmentMsAt(seg: CampaignSegment, now: number): number | null {
    if (seg.start === null) return null;
    return (seg.end ?? this.elapsedAt(now)) - seg.start;
  }

  load(): Promise<void> {
    this.#loadPromise ??= (async () => {
      try {
        const raw = await persistGet(this.#key);
        if (raw) {
          this.#restore(JSON.parse(raw) as PersistShape);
          return;
        }
        const legacy = await persistGet(this.#legacyKey);
        if (!legacy) return;
        const migrated = fromLegacy(JSON.parse(legacy) as LegacyShape);
        if (migrated && this.#restore(migrated)) this.#save();
        void persistRemove(this.#legacyKey);
      } catch { /* ignore corrupt state */ }
    })();
    return this.#loadPromise;
  }

  start() {
    if (this.state === 'running') return;
    if (this.state === 'idle') {
      this.#accumulated = 0;
      this.currentIndex = 0;
      this.segments = this.#freshSegments();
      this.segments[0].start = 0;
    }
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

  reset() {
    this.state = 'idle';
    this.#accumulated = 0;
    this.#since = null;
    this.currentIndex = -1;
    this.segments = this.#freshSegments();
    void persistRemove(this.#key);
  }

  /** Forward-only: re-entering an earlier act's town never rewinds a split. */
  protected advanceTo(index: number, timeMs: number) {
    if (this.#since === null || index <= this.currentIndex) return;
    // Log stamps are whole seconds, so a line from the second the run resumed can read up to 999 ms early.
    if (timeMs + 1000 <= this.#since) return;
    const at = this.#accumulated + Math.max(0, timeMs - this.#since);
    const current = this.segments[this.currentIndex];
    if (current && current.end === null) current.end = at;
    this.segments[index].start = at;
    this.currentIndex = index;
    this.#save();
  }

  #freshSegments(): CampaignSegment[] {
    return this.#defs.map((d) => ({ key: d.key, label: d.label, start: null, end: null }));
  }

  #restore(d: PersistShape): boolean {
    if (!Array.isArray(d.segments) || d.segments.length !== this.#defs.length) return false;
    if (d.state !== 'running' && d.state !== 'paused') return false;
    const since = d.state === 'running' && typeof d.since === 'number' ? d.since : null;
    this.state = since === null ? 'paused' : 'running';
    this.#since = since;
    this.#accumulated = typeof d.accumulated === 'number' ? d.accumulated : 0;
    this.currentIndex = typeof d.currentIndex === 'number' ? d.currentIndex : 0;
    this.segments = this.#defs.map((def, i) => ({
      key: def.key,
      label: def.label,
      start: d.segments[i]?.start ?? null,
      end: d.segments[i]?.end ?? null,
    }));
    return true;
  }

  #save() {
    const data: PersistShape = {
      state: this.state,
      accumulated: this.#accumulated,
      since: this.#since,
      currentIndex: this.currentIndex,
      segments: this.segments.map(({ start, end }) => ({ start, end })),
    };
    void persistSet(this.#key, JSON.stringify(data));
  }
}
