// "Einrichtung": what a fresh vizzy can be connected to, in one list at the
// top of the "Aktuell" tab — Whisper for live lyrics, Spotify, Lyrics Helper.
// Like the news below it, this is a shop window: every block is the same
// component that sits at its fixed place (the Verbindungen tab), with its
// state next to it. Nothing here is required; the picture runs without it.

import { useState, type ReactNode } from "react";
import { keyLabel } from "../keys";
import { Section, revealSection } from "../ui/ParamRow";
import { LyricsControl } from "../lyrics/controls";
import { useLyrics } from "../lyrics/store";
import { useWhisperLocal, whisperLocal } from "../lyrics/whisperLocal";
import { SpotifySection } from "../regie/SpotifySection";
import { NewHelperSection } from "../regie/NewHelperSection";
import { useSpotifyStatus } from "../regie/spotify";
import { useNewHelper } from "../regie/newHelper";
import "./setup.css";

const inTauri = "__TAURI_INTERNALS__" in window;
const HINT_KEY = "vizzy.setup.hint";

/** A fresh install: nothing of vizzy in this profile yet. Read once, before
 *  anything else writes its own keys. */
const FRESH = (() => {
  try {
    return localStorage.getItem(HINT_KEY) === null && localStorage.getItem("vizzy.news.seen") === null;
  } catch {
    return false;
  }
})();

function Step({
  done,
  title,
  text,
  home,
  onHome,
  children,
}: {
  done: boolean;
  title: string;
  text: string;
  home: string;
  onHome?: () => void;
  children: ReactNode;
}) {
  return (
    <article className={`setup-step ${done ? "done" : ""}`}>
      <h3 className="news-title">
        <span className="setup-mark" aria-hidden>
          {done ? "✓" : "○"}
        </span>
        {title}
        <span className="setup-state">{done ? "eingerichtet" : "offen"}</span>
      </h3>
      <p className="set-note">{text}</p>
      <div className="news-controls">{children}</div>
      {onHome ? (
        <button type="button" className="news-home" onClick={onHome}>
          {home} →
        </button>
      ) : (
        <p className="set-hint">Fester Platz: {home}</p>
      )}
    </article>
  );
}

export function SetupGuide({ onTab }: { onTab: (tab: string) => void }) {
  const { cfg } = useLyrics();
  useWhisperLocal();
  const sp = useSpotifyStatus();
  const nh = useNewHelper();

  const whisperDone = cfg.server === "custom" || whisperLocal.ready(cfg.localModel);
  // connected, and Spotify actually answers (a 403 leaves the login standing)
  const spotifyDone = sp.connected && !sp.error;
  const helperDone = !!nh.status.baseUrl && nh.status.hasToken;
  const done = [whisperDone, spotifyDone, helperDone].filter(Boolean).length;
  const appOnly = <p className="set-note">Nur in der App — im Browser läuft eine Demo.</p>;

  return (
    <Section id="setup" title="Einrichtung" badge={`${done} von 3`} defaultOpen={done < 3}>
      <p className="set-note">
        vizzy läuft schon: Es hört, was dein Rechner abspielt, und macht daraus das Bild. Die drei Dinge hier sind
        freiwillig und bauen aufeinander auf.
      </p>
      <Step
        done={whisperDone}
        title="Lyrics mitlesen"
        text={`vizzy schreibt mit, was gesungen wird, und zeigt es im Bild (${keyLabel("lyrics")}). Dafür lädt es einmal Whisper herunter. Das braucht eine Grafikkarte.`}
        home="Verbindungen → Whisper"
        onHome={() => {
          onTab("conn");
          revealSection("lyrics.server");
        }}
      >
        <LyricsControl id="whisper" />
        <LyricsControl id="enabled" />
      </Step>
      <Step
        done={spotifyDone}
        title="Spotify verbinden"
        text="Welcher Song läuft, erkennt vizzy unter Windows auch so. Mit Spotify kommen Playlists für die Regie dazu, und Aufnahmen lassen sich einem Song zuordnen."
        home="Verbindungen"
        onHome={() => onTab("conn")}
      >
        {inTauri ? <SpotifySection /> : appOnly}
      </Step>
      <Step
        done={helperDone}
        title="Lyrics Helper verbinden"
        text="Kennt Lyrics Helper einen Song mit Zeiten, zeigt vizzy den Text pünktlich statt hinterher. Umgekehrt schickt vizzy dorthin, was es gehört hat."
        home="Verbindungen"
        onHome={() => onTab("conn")}
      >
        {inTauri ? <NewHelperSection /> : appOnly}
      </Step>
    </Section>
  );
}

/** On the stage of a fresh install: one line that leads to the list above.
 *  Gone for good once it was clicked or closed. */
export function SetupHint({ onOpen }: { onOpen: () => void }) {
  const [show, setShow] = useState(FRESH);
  if (!show) return null;
  const close = () => {
    setShow(false);
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      // storage unavailable: gone for this session
    }
  };
  return (
    <div className="setup-hint" role="status">
      <button
        type="button"
        className="setup-hint-go"
        onClick={() => {
          close();
          onOpen();
        }}
      >
        Neu hier? Lyrics, Spotify und Lyrics Helper einrichten →
      </button>
      <button type="button" className="setup-hint-x" onClick={close} aria-label="Hinweis schließen" title="Schließen">
        ×
      </button>
    </div>
  );
}
