// Top left of the stage: what is playing, or — while nothing reports a
// song — what vizzy listens to. One click opens the cockpit. It replaces
// the source dropdown that used to sit here (the source is chosen under
// Einstellungen → Klang) and the ♪ button.

import { useNowPlaying } from "../regie/nowPlaying";
import { keyLabel, withKey } from "../keys";

export function SongChip({
  source,
  active,
  onClick,
}: {
  /** the audio source's name, shown when no song is known */
  source: string;
  /** the cockpit is open */
  active: boolean;
  onClick: () => void;
}) {
  const { track } = useNowPlaying();
  const playing = track?.status === "playing";
  const song = track && track.status !== "other" ? track : null;
  return (
    <button
      type="button"
      className={`song-chip ${active ? "active" : ""}`}
      onClick={onClick}
      title={withKey(`Audio-Quelle: ${source} · Klick: Cockpit`, "cockpit")}
      aria-label="Cockpit öffnen: laufender Song"
      aria-pressed={active}
      aria-keyshortcuts={keyLabel("cockpit")}
    >
      <span className={`song-chip-dot ${playing ? "on" : ""}`} aria-hidden="true" />
      {song ? (
        <>
          <span className="song-chip-title">{song.title}</span>
          {song.artist && <span className="song-chip-artist">· {song.artist}</span>}
        </>
      ) : (
        <span className="song-chip-artist">{source}</span>
      )}
    </button>
  );
}
