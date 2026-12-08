// "Einfach | Alles": how much of the settings drawer is on screen.
//
// Einfach (the default) shows a few controls per tab that anyone
// understands, and folds the rest into one "Mehr Einstellungen" block at the
// end of the tab. Alles shows every tab the way it always was. Which
// controls count as simple is decided here, in one list, like the keys in
// keys.ts — a control is never copied, the simple view places the same
// component (`renderControl`) and the folded block leaves it out.

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

export type Detail = "simple" | "all";

const KEY = "vizzy.settings.detail";
const listeners = new Set<() => void>();

function load(): Detail {
  try {
    return localStorage.getItem(KEY) === "all" ? "all" : "simple";
  } catch {
    return "simple";
  }
}

let current: Detail = load();

export const detail = {
  get: (): Detail => current,
  set(d: Detail) {
    if (d === current) return;
    current = d;
    try {
      localStorage.setItem(KEY, d);
    } catch {
      // storage unavailable: kept for this session
    }
    for (const l of listeners) l();
  },
};

export function useDetail(): Detail {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}

/** The simple view of each tab, top to bottom. References as in news.ts:
 *  "param:<group>.<key>", "lyrics:<id>", "app:<id>", "vibe:<id>". Tabs not
 *  listed here have no simple view (they are short already). */
export const SIMPLE: Record<string, string[]> = {
  audio: ["param:audio.gain"],
  bild: ["vibe:quality", "app:layerB"],
  auto: ["app:autoSwitch", "vibe:switchTempo", "app:favOnly"],
  lyrics: ["lyrics:enabled", "vibe:lyricsLook", "param:lyrics.size", "param:lyrics.place"],
  app: ["param:ui.hideDelay", "app:presentation"],
};

const SIMPLE_REFS = new Set(Object.values(SIMPLE).flat());

/** true inside the folded block of the simple view: controls that the
 *  simple view already shows above leave themselves out there. */
const FoldedContext = createContext(false);

/** Whether the control `ref` should stay away because it is on screen
 *  already, in the simple part of the same tab. */
export function useShownAbove(ref: string): boolean {
  return useContext(FoldedContext) && SIMPLE_REFS.has(ref);
}

/** The rest of a tab. In "Alles" it is just there; in "Einfach" it waits
 *  behind one button — and opens by itself when a link wants a section in
 *  it (revealSection) or the drawer was opened on one of its sections. */
export function More({ children, open: forced = false }: { children: ReactNode; open?: boolean }) {
  const d = useDetail();
  const [open, setOpen] = useState(forced);
  useEffect(() => {
    if (forced) setOpen(true);
  }, [forced]);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener("vizzy:reveal-section", on);
    return () => window.removeEventListener("vizzy:reveal-section", on);
  }, []);
  if (d === "all") return <>{children}</>;
  return (
    <div className={`more-block ${open ? "open" : ""}`}>
      <button type="button" className="more-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="psec-caret">{open ? "▾" : "▸"}</span> Mehr Einstellungen
        {!open && <small className="set-hint"> · alles Weitere in diesem Bereich</small>}
      </button>
      {open && <FoldedContext.Provider value={true}>{children}</FoldedContext.Provider>}
    </div>
  );
}

/** The switch in the drawer head. */
export function DetailSwitch() {
  const d = useDetail();
  return (
    <div className="set-seg detail-switch" role="radiogroup" aria-label="Wie viel zeigen">
      {(
        [
          ["simple", "Einfach", "Nur das Wichtigste, der Rest unter „Mehr Einstellungen“"],
          ["all", "Alles", "Jeder Regler, offen"],
        ] as const
      ).map(([id, label, title]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={d === id}
          className={`mode-btn ${d === id ? "active" : ""}`}
          title={title}
          onClick={() => detail.set(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
