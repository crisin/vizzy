// Frequency listeners + modulation routing. A listener watches a Hz range
// of the analysis bands and produces a smoothed 0..1 value; assignments
// route those values onto any editor parameter as an offset.

import { PARAM_SCHEMAS, params } from "./params";
import { live } from "./milkdrop/live";

// must match the Rust analyzer's band layout
const NUM_BANDS = 64;
const F_MIN = 40;
const F_MAX = 16000;

/** What a listener hears: a frequency range of the mix, or the singing
 *  voice from the analyzer (src-tauri/src/voice.rs). */
export type ListenerSource = "bands" | "voice" | "gate" | "pitch";

export const SOURCE_LABELS: Record<ListenerSource, string> = {
  bands: "Frequenzband",
  voice: "Stimme (Lautstärke)",
  gate: "Gesang an/aus",
  pitch: "Tonhöhe",
};

export type Listener = {
  id: number;
  name: string;
  /** default "bands" (listeners saved before there was a choice) */
  source?: ListenerSource;
  from: number; // Hz
  to: number; // Hz
  gain: number;
  attack: number; // ms
  release: number; // ms
};

export type Assignment = {
  id: number;
  listenerId: number;
  group: string;
  key: string;
  amount: number; // -1..1 of the target's full range
};

type Stored = { listeners: Listener[]; assignments: Assignment[]; nextId: number; voiceAdded?: boolean };

const STORAGE_KEY = "vizzy.routing.v1";

function bandForHz(hz: number): number {
  const k = (NUM_BANDS * Math.log(hz / F_MIN)) / Math.log(F_MAX / F_MIN);
  return Math.min(NUM_BANDS - 1, Math.max(0, Math.round(k)));
}

const DEFAULTS: Stored = {
  listeners: [
    { id: 1, name: "Bass", from: 40, to: 140, gain: 1.2, attack: 30, release: 200 },
    { id: 2, name: "Mitten", from: 400, to: 2000, gain: 1, attack: 40, release: 250 },
    { id: 3, name: "Höhen", from: 6000, to: 16000, gain: 1.5, attack: 20, release: 180 },
    VOICE_LISTENER(4),
  ],
  assignments: [],
  nextId: 5,
  voiceAdded: true,
};

function VOICE_LISTENER(id: number): Listener {
  return { id, name: "Stimme", source: "voice", from: 250, to: 4000, gain: 1, attack: 20, release: 150 };
}

/** 80 Hz … 1 kHz on a log scale → 0..1 */
function pitchNorm(hz: number): number {
  return Math.min(1, Math.max(0, Math.log2(hz / 80) / Math.log2(1000 / 80)));
}

class ListenerEngine {
  listeners: Listener[];
  assignments: Assignment[];
  /** current smoothed values by listener id (read by the routing UI meters) */
  readonly values = new Map<number, number>();
  private nextId: number;

  constructor() {
    let stored: Stored | null = null;
    try {
      stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    } catch {
      stored = null;
    }
    this.listeners = stored?.listeners ?? DEFAULTS.listeners;
    this.assignments = stored?.assignments ?? DEFAULTS.assignments;
    this.nextId = stored?.nextId ?? DEFAULTS.nextId;
    // routings saved before the voice existed get one "Stimme" listener, once
    this.voiceAdded = stored ? !!stored.voiceAdded : true;
    if (!this.voiceAdded) {
      this.listeners = [...this.listeners, VOICE_LISTENER(this.nextId++)];
      this.voiceAdded = true;
      this.save();
    }
  }

  private voiceAdded: boolean;
  private lastPitch = 0;

  /** The raw 0..1(+) value a listener's source delivers right now. */
  private raw(l: Listener, bands: Float32Array): number {
    switch (l.source ?? "bands") {
      case "voice":
        return live.voice;
      case "gate":
        return live.voiceGate ? 1 : 0;
      case "pitch":
        // hold the last trusted pitch, so a gap does not drop to the bottom
        if (live.pitchConf > 0.4 && live.pitch > 0) this.lastPitch = pitchNorm(live.pitch);
        return this.lastPitch;
      default: {
        const b0 = bandForHz(Math.min(l.from, l.to));
        const b1 = Math.max(b0, bandForHz(Math.max(l.from, l.to)));
        let sum = 0;
        for (let b = b0; b <= b1; b++) sum += bands[b] ?? 0;
        return sum / (b1 - b0 + 1);
      }
    }
  }

  /** Called once per animation frame with the raw normalized bands. */
  update(bands: Float32Array, dt: number) {
    params.clearMods();
    for (const l of this.listeners) {
      const target = Math.min(1.5, this.raw(l, bands) * l.gain);

      const current = this.values.get(l.id) ?? 0;
      const tau = (target > current ? l.attack : l.release) / 1000;
      const k = 1 - Math.exp(-dt / Math.max(0.001, tau));
      this.values.set(l.id, current + (target - current) * k);
    }
    for (const a of this.assignments) {
      const def = PARAM_SCHEMAS[a.group]?.find((d) => d.key === a.key);
      if (!def) continue;
      const v = this.values.get(a.listenerId) ?? 0;
      params.addMod(a.group, a.key, v * a.amount * (def.max - def.min));
    }
  }

  addListener(): Listener {
    const l: Listener = {
      id: this.nextId++,
      name: `Listener ${this.nextId - 1}`,
      from: 200,
      to: 800,
      gain: 1,
      attack: 30,
      release: 200,
    };
    this.listeners.push(l);
    this.save();
    return l;
  }

  // The routing panel reads the lists directly and redraws itself after its
  // own changes; an undo comes from outside it and has to say so.
  private watchers = new Set<() => void>();
  onChange(fn: () => void): () => void {
    this.watchers.add(fn);
    return () => {
      this.watchers.delete(fn);
    };
  }
  private changed() {
    this.save();
    for (const fn of this.watchers) fn();
  }

  /** Deletes the listener and its assignments. Returns the way back. */
  removeListener(id: number): () => void {
    const listenersBefore = this.listeners;
    const assignmentsBefore = this.assignments;
    this.listeners = this.listeners.filter((l) => l.id !== id);
    this.assignments = this.assignments.filter((a) => a.listenerId !== id);
    this.values.delete(id);
    this.save();
    return () => {
      if (this.listeners.some((l) => l.id === id)) return;
      this.listeners = mergeBack(listenersBefore, this.listeners, (l) => l.id === id);
      this.assignments = mergeBack(assignmentsBefore, this.assignments, (a) => a.listenerId === id);
      this.changed();
    };
  }

  addAssignment(): Assignment {
    const a: Assignment = {
      id: this.nextId++,
      listenerId: this.listeners[0]?.id ?? 1,
      group: "radial",
      key: "radius",
      amount: 0.3,
    };
    this.assignments.push(a);
    this.save();
    return a;
  }

  /** Returns the way back. */
  removeAssignment(id: number): () => void {
    const before = this.assignments;
    this.assignments = this.assignments.filter((a) => a.id !== id);
    this.save();
    return () => {
      if (this.assignments.some((a) => a.id === id)) return;
      // its listener may be gone by now; an assignment to nothing stays out
      const gone = before.find((a) => a.id === id);
      if (!gone || !this.listeners.some((l) => l.id === gone.listenerId)) return;
      this.assignments = mergeBack(before, this.assignments, (a) => a.id === id);
      this.changed();
    };
  }

  save() {
    try {
      const data: Stored = {
        listeners: this.listeners,
        assignments: this.assignments,
        nextId: this.nextId,
        voiceAdded: this.voiceAdded,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // storage unavailable — routing still works for this session
    }
  }
}

/** `before` in its old order, with the deleted ones (`wasGone`) back in
 *  place, the others as they are now, and what was added since at the end. */
function mergeBack<T extends { id: number }>(before: T[], now: T[], wasGone: (x: T) => boolean): T[] {
  const current = new Map(now.map((x) => [x.id, x]));
  const old = new Set(before.map((x) => x.id));
  return [
    ...before.filter((x) => wasGone(x) || current.has(x.id)).map((x) => current.get(x.id) ?? x),
    ...now.filter((x) => !old.has(x.id)),
  ];
}

export const routing = new ListenerEngine();
export const ROUTING_STORAGE_KEY = STORAGE_KEY;
