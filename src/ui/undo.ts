// "Gelöscht · Rückgängig" from anywhere. PLAN-ux: deleting offers undo. The
// toast and its timer live in App; a store or a workshop that deletes
// something offers the way back through here instead of having the
// function handed down through every component in between.

type Offer = (msg: string, run: () => void) => void;

let sink: Offer | null = null;

export const undoOffers = {
  /** `run` puts back what was just deleted; `msg` says what that was. */
  offer(msg: string, run: () => void) {
    sink?.(msg, run);
  },
  /** App shows the offers. Returns the detach. */
  attach(fn: Offer): () => void {
    sink = fn;
    return () => {
      if (sink === fn) sink = null;
    };
  },
};
