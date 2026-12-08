// Which player says what is playing: automatic, or one app pinned. Set once
// under Einstellungen → Verbindungen (it used to sit in the cockpit).

import { useEffect, useState } from "react";
import { appLabel, nowPlaying, useNowPlaying, type MediaSession } from "./nowPlaying";
import "./regie.css";

export function SongSourceSection() {
  const { prefer } = useNowPlaying();
  const [sessions, setSessions] = useState<MediaSession[]>([]);
  const refresh = () => void nowPlaying.sessions().then(setSessions);
  useEffect(refresh, []);

  // the pinned app might not be running right now — keep it selectable
  const apps = new Map<string, string>();
  for (const s of sessions) apps.set(s.app, appLabel(s.app));
  if (prefer && ![...apps.keys()].some((a) => a.toLowerCase().includes(prefer.toLowerCase())))
    apps.set(prefer, `${prefer} (nicht aktiv)`);

  return (
    <section className="cockpit-sec">
      <label className="cockpit-label" htmlFor="np-source">
        Song erkennen über
      </label>
      <div className="cockpit-row">
        <select
          id="np-source"
          className="src-select"
          value={prefer ?? ""}
          onChange={(e) => nowPlaying.setPrefer(e.target.value || null)}
          onFocus={refresh}
        >
          <option value="">Automatisch (was gerade spielt)</option>
          {[...apps].map(([app, label]) => (
            <option key={app} value={app}>
              {label}
            </option>
          ))}
        </select>
        <button type="button" className="mode-btn" onClick={refresh} title="Player neu suchen">
          ↻
        </button>
      </div>
      <p className="set-note">
        Spotify, Browser und andere Player mit Windows-Mediensteuerung werden von selbst erkannt. Hier lässt sich einer
        festlegen, wenn mehrere gleichzeitig laufen.
      </p>
    </section>
  );
}
