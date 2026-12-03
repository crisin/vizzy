// Getting the picture back without a restart. A WebGL context can go away
// under a running app — the graphics driver resets, the machine wakes from
// standby, the GPU process of the webview is restarted. Nothing throws when
// that happens: draw calls just do nothing, and the picture stays black.
//
// So the render loop asks (`contextLost`), throws the dead renderer away and
// builds a new one, and a renderer that cannot be built is tried again later
// (`Retry`) instead of being given up on for the rest of the evening.

/** Pauses between attempts: quick at first, then every half minute. */
const STEPS_MS = [500, 2000, 5000, 15_000, 30_000];
/** from this many failures in a row on, the user is told */
const TELL_AFTER = 3;

export class Retry {
  private fails = 0;
  private at = 0;

  /** May the next attempt run? */
  due(now = performance.now()): boolean {
    return now >= this.at;
  }

  /** An attempt failed. True when it is time to say so on screen. */
  failed(now = performance.now()): boolean {
    this.at = now + STEPS_MS[Math.min(this.fails, STEPS_MS.length - 1)];
    this.fails += 1;
    return this.fails >= TELL_AFTER;
  }

  /** Wait once before the next attempt, without counting a failure. */
  pause(now = performance.now()) {
    this.at = now + STEPS_MS[0];
  }

  ok() {
    this.fails = 0;
    this.at = 0;
  }
}

/** Butterchurn draws on an internal WebGL2 canvas it keeps as `gl`. */
export function contextLost(viz: unknown): boolean {
  const gl = (viz as { gl?: { isContextLost?: () => boolean } } | null)?.gl;
  return !!gl && typeof gl.isContextLost === "function" && gl.isContextLost();
}

// What the render loop has to say to the person in front of the screen. The
// loop lives outside React; App shows these as a toast.
type Listener = (msg: string) => void;
const listeners = new Set<Listener>();

export const renderNotice = {
  on(fn: Listener): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  say(msg: string) {
    for (const fn of listeners) fn(msg);
  },
};

export const NOTICE_LOST = "Grafik wurde zurückgesetzt – das Bild kommt gleich wieder";
export const NOTICE_STUCK = "Das Bild lässt sich gerade nicht aufbauen (Grafiktreiber?) – vizzy versucht es weiter";
