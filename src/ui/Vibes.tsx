// Vibes: one button that sets several parameters at once — "Karaoke" for
// the lyrics, "Wild" for the auto-switch, "Flüssig" for the renderer. They
// are the simple view's way into groups that otherwise take a dozen sliders.
// A vibe is only a set of values: the sliders stay where they are, and a
// vibe whose values no longer all match shows up as "Eigene".

import { useEffect, useReducer } from "react";
import { paramDef, applySideEffects } from "./ParamControl";
import { params } from "../params";

type Vibe = { id: string; label: string; values: Record<string, number> };

export type VibeSet = {
  label: string;
  hint: string;
  group: string;
  vibes: Vibe[];
};

export const VIBES: Record<string, VibeSet> = {
  lyricsLook: {
    label: "Look",
    hint: "Setzt Stil, Farbe, Animation, Hintergrund und Effekte der Lyrics auf einmal",
    group: "lyrics",
    vibes: [
      {
        id: "dezent",
        label: "Dezent",
        values: { style: 0, color: 0, anim: 1, bg: 0, waves: 0, wobble: 0, pulse: 0, kick: 0, font: 0, weight: 700, lines: 2 },
      },
      {
        id: "karaoke",
        label: "Karaoke",
        values: { style: 1, color: 1, anim: 3, bg: 1, waves: 0, wobble: 0, pulse: 0, kick: 0, font: 0, weight: 800, lines: 2 },
      },
      {
        id: "show",
        label: "Show",
        values: { style: 3, color: 4, anim: 4, bg: 0, waves: 2, wobble: 12, pulse: 0.15, kick: 0.6, font: 2, weight: 900, lines: 3 },
      },
    ],
  },
  switchTempo: {
    label: "Wechsel-Tempo",
    hint: "Wie oft und wie hart das Bild wechselt: Überblendung, Wartezeit, Takt, Dynamik",
    group: "milkdrop",
    vibes: [
      { id: "ruhig", label: "Ruhig", values: { blend: 5, cooldown: 60, switchOn: 4, phraseDyn: 0.2 } },
      { id: "normal", label: "Normal", values: { blend: 2.7, cooldown: 30, switchOn: 3, phraseDyn: 0.35 } },
      { id: "wild", label: "Wild", values: { blend: 0.8, cooldown: 10, switchOn: 1, phraseDyn: 0.6 } },
    ],
  },
  quality: {
    label: "Qualität",
    hint: "Flüssig rendert mit halber Auflösung und 60 FPS — schont Laptop und Akku",
    group: "render",
    vibes: [
      { id: "fluessig", label: "Flüssig", values: { scale: 50, fpsCap: 60 } },
      { id: "ausgewogen", label: "Ausgewogen", values: { scale: 75, fpsCap: 120 } },
      { id: "schoen", label: "Schön", values: { scale: 100, fpsCap: 120 } },
    ],
  },
};

/** The vibe the group's values match right now, or null ("Eigene"). */
export function activeVibe(set: VibeSet): string | null {
  for (const v of set.vibes) {
    const all = Object.entries(v.values).every(([key, val]) => {
      const def = paramDef(set.group, key);
      return !!def && Math.abs(params.getBase(set.group, key) - val) <= def.step / 2;
    });
    if (all) return v.id;
  }
  return null;
}

export function applyVibe(set: VibeSet, id: string) {
  const v = set.vibes.find((x) => x.id === id);
  if (!v) return;
  for (const [key, val] of Object.entries(v.values)) {
    params.set(set.group, key, val);
    applySideEffects(set.group, key, val);
  }
}

export function VibeControl({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  // a slider elsewhere can turn "Karaoke" into "Eigene"
  useEffect(() => params.subscribe(bump), []);
  const set = VIBES[id];
  if (!set) return null;
  const active = activeVibe(set);
  return (
    <div className="vibe-row">
      <span className="set-label">
        {set.label}
        <small className="set-hint">{set.hint}</small>
      </span>
      <div className="set-seg" role="radiogroup" aria-label={set.label}>
        {set.vibes.map((v) => (
          <button
            key={v.id}
            type="button"
            role="radio"
            aria-checked={active === v.id}
            className={`mode-btn ${active === v.id ? "active" : ""}`}
            onClick={() => {
              applyVibe(set, v.id);
              onChanged?.();
            }}
          >
            {v.label}
          </button>
        ))}
        {active === null && (
          <span className="mode-btn active vibe-own" title="Eigene Werte — unter „Mehr Einstellungen“ verstellt">
            Eigene
          </span>
        )}
      </div>
    </div>
  );
}
