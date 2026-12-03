// "Gelöscht · Rückgängig". PLAN-ux: deleting offers undo. Whoever deletes
// something — App, a store, a workshop — offers the way back here; App
// shows the newest offer as a toast with a button.
//
// Offers stack: deleting a second thing does not make the first one final.
// Each stays for its own eight seconds from the moment it was made — no
// longer, because some deletions only really happen when their time is up
// (a Whisper model, lyrics/whisperLocal.ts) and their undo must not be
// offered after that. "Rückgängig" takes back the newest; the one before it
// shows again for the time it has left.

import { useSyncExternalStore } from "react";

/** How long one deletion can be taken back. */
export const UNDO_MS = 8000;

type Entry = { msg: string; run: () => void; until: number };

/** What the toast shows: the newest offer, and how many wait behind it. */
export type UndoView = { msg: string; more: number } | null;

/** The stack itself, without timers or React: `now` comes from outside. */
export class UndoStack {
  private entries: Entry[] = [];

  offer(msg: string, run: () => void, now: number) {
    this.drop(now);
    this.entries.push({ msg, run, until: now + UNDO_MS });
  }

  /** Takes the newest offer that is still good off the stack. */
  take(now: number): (() => void) | null {
    this.drop(now);
    return this.entries.pop()?.run ?? null;
  }

  /** Forgets the offers whose time is up. */
  drop(now: number) {
    this.entries = this.entries.filter((e) => e.until > now);
  }

  view(now: number): UndoView {
    this.drop(now);
    const top = this.entries[this.entries.length - 1];
    return top ? { msg: top.msg, more: this.entries.length - 1 } : null;
  }

  /** When the next offer runs out, or null with none left. */
  nextExpiry(): number | null {
    return this.entries.length ? Math.min(...this.entries.map((e) => e.until)) : null;
  }
}

const stack = new UndoStack();
const listeners = new Set<() => void>();
let snap: UndoView = null;
let timer = 0;

function refresh() {
  const now = performance.now();
  const next = stack.view(now);
  // same content: keep the object, so React does not re-render for nothing
  if (next?.msg !== snap?.msg || next?.more !== snap?.more) {
    snap = next;
    for (const fn of listeners) fn();
  }
  window.clearTimeout(timer);
  const until = stack.nextExpiry();
  if (until !== null) timer = window.setTimeout(refresh, Math.max(0, until - now) + 10);
}

export const undoOffers = {
  /** `run` puts back what was just deleted; `msg` says what that was. */
  offer(msg: string, run: () => void) {
    stack.offer(msg, run, performance.now());
    refresh();
  },
  /** The button: take back the newest deletion. */
  undo() {
    const run = stack.take(performance.now());
    refresh();
    run?.();
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  getSnapshot: (): UndoView => snap,
};

export function useUndo(): UndoView {
  return useSyncExternalStore(undoOffers.subscribe, undoOffers.getSnapshot);
}
