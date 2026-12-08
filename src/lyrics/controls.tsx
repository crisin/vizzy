// The switches of the lyrics config (lyrics.json) as named controls. The
// Lyrics tab places them in its sections; the "Aktuell" tab shows the same
// ones next to the news they belong to — one implementation per switch.

import { useEffect, useId, useState, type ReactNode } from "react";
import { keyLabel } from "../keys";
import { useShownAbove } from "../ui/Detail";
import { useNewHelper } from "../regie/newHelper";
import { DEFAULT_CONFIG, PRESETS, lyrics, presetOf, useLyrics, type LyricsConfig } from "./store";
import { sizeLabel, useWhisperLocal, whisperLocal } from "./whisperLocal";

/** class for a row whose value is not the default ("nur Geändertes") */
function mark(cfg: LyricsConfig, key: keyof LyricsConfig): string {
  return cfg[key] !== DEFAULT_CONFIG[key] ? "changed" : "";
}

function Enabled() {
  const { cfg } = useLyrics();
  return (
    <label className={`set-row set-row-toggle ${mark(cfg, "enabled")}`}>
      <input type="checkbox" checked={cfg.enabled} onChange={(e) => lyrics.configure({ enabled: e.target.checked })} />
      <span className="set-label">
        Live-Lyrics ({keyLabel("lyrics")})
        <small className="set-hint">
          Whisper schreibt auf deinem Rechner mit, was gerade gesungen wird — 1–3 s hinter der Musik.
        </small>
      </span>
    </label>
  );
}

/** Where Whisper runs: vizzy's own (download, status) or a server of your
 *  own (address, test). */
function Whisper() {
  const { cfg, inferMs } = useLyrics();
  const builtin = cfg.server !== "custom";
  return (
    <div className={`lyr-form ${mark(cfg, "server")}`}>
      <span className="set-label">
        Whisper
        <small className="set-hint">
          {builtin
            ? "vizzy lädt Whisper einmal herunter und startet es selbst, solange Live-Lyrics an ist."
            : "Ein Whisper-Server, den du selbst betreibst — auf diesem oder einem anderen Rechner."}
        </small>
      </span>
      <div className="set-seg" role="radiogroup" aria-label="Wo Whisper läuft">
        {(
          [
            ["builtin", "Eingebaut"],
            ["custom", "Eigener Server"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={builtin === (id === "builtin")}
            className={`mode-btn ${builtin === (id === "builtin") ? "active" : ""}`}
            onClick={() => lyrics.configure({ server: id })}
          >
            {label}
          </button>
        ))}
      </div>
      {builtin ? <WhisperBuiltin inferMs={cfg.enabled ? inferMs : 0} /> : <WhisperCustom />}
    </div>
  );
}

function WhisperBuiltin({ inferMs }: { inferMs: number }) {
  const { cfg } = useLyrics();
  const w = useWhisperLocal();
  // the control is shown in several places at once; each needs its own group
  const radioName = useId();
  if (w.state === "unsupported") {
    return (
      <p className="set-note">
        Für dieses System gibt es das eingebaute Whisper noch nicht. „Eigener Server“ funktioniert.
      </p>
    );
  }
  const chosen = w.models.find((m) => m.id === cfg.localModel) ?? w.models[0];
  const ready = !!chosen && whisperLocal.ready(chosen.id);
  const dl = w.download;
  const pct = dl && dl.totalBytes > 0 ? Math.min(100, Math.round((dl.doneBytes / dl.totalBytes) * 100)) : 0;
  return (
    <>
      {w.models.length > 1 && (
        <div className="lyr-models" role="radiogroup" aria-label="Whisper-Modell">
          {w.models.map((m) => (
            <label key={m.id} className={`lyr-model ${m.id === chosen?.id ? "active" : ""}`}>
              <input
                type="radio"
                name={radioName}
                checked={m.id === chosen?.id}
                onChange={() => lyrics.configure({ localModel: m.id })}
              />
              <span>
                <b>{m.label}</b> · {sizeLabel(m.size)}
                {m.installed ? " · geladen" : ""}
                <small className="set-hint">{m.does}</small>
              </span>
            </label>
          ))}
        </div>
      )}

      {dl ? (
        <div className="lyr-dl">
          <progress className="lyr-progress" max={100} value={pct} aria-label="Download" />
          <div className="lyr-row">
            <span className="lyr-test">
              Lädt {dl.what} · {sizeLabel(dl.doneBytes)} von {sizeLabel(dl.totalBytes)}
            </span>
            <span className="lyr-grow" />
            <button type="button" className="mode-btn" onClick={() => whisperLocal.cancel()}>
              Abbrechen
            </button>
          </div>
        </div>
      ) : !ready && chosen ? (
        <div className="lyr-dl">
          <button type="button" className="mode-btn active" onClick={() => whisperLocal.setup(chosen.id)}>
            Whisper einrichten · lädt {sizeLabel(whisperLocal.missingBytes(chosen.id))}
          </button>
          <small className="set-hint">Einmalig. Ein abgebrochener Download macht beim nächsten Mal dort weiter.</small>
        </div>
      ) : w.state === "failed" ? (
        <div className="lyr-dl">
          <span className="lyr-test bad">Whisper startet nicht: {w.message}</span>
          <button type="button" className="mode-btn" onClick={() => whisperLocal.retry()}>
            Noch einmal versuchen
          </button>
        </div>
      ) : w.state === "running" ? (
        <>
          <p className="set-note lyr-status">
            <span className="lyr-dot" aria-hidden /> Läuft · {w.backend ?? "Whisper"}
            {inferMs ? ` · ${inferMs} ms pro Durchlauf` : ""}
          </p>
          {w.backend === "Prozessor" && (
            <span className="lyr-test bad">
              Whisper hat keine passende Grafikkarte gefunden und rechnet auf dem Prozessor. Dafür ist es zu langsam —
              der Text kommt viele Sekunden zu spät.{" "}
              <button type="button" className="mode-btn" onClick={() => whisperLocal.retry()}>
                Noch einmal mit Grafikkarte versuchen
              </button>
            </span>
          )}
        </>
      ) : w.state === "starting" ? (
        <p className="set-note">Whisper lädt das Modell … (beim ersten Mal bis zu einer Minute)</p>
      ) : (
        <p className="set-note">
          {cfg.enabled ? "Whisper startet gleich …" : "Bereit. Startet, sobald Live-Lyrics an ist."}
        </p>
      )}
      {w.downloadError && !dl && <span className="lyr-test bad">{w.downloadError}</span>}
    </>
  );
}

function WhisperCustom() {
  const { cfg } = useLyrics();
  const [url, setUrl] = useState(cfg.url);
  const [test, setTest] = useState<{ busy: boolean; msg: string; ok: boolean } | null>(null);
  useEffect(() => setUrl(cfg.url), [cfg.url]);
  const runTest = () => {
    setTest({ busy: true, msg: "Prüfe …", ok: false });
    lyrics
      .test(url.trim())
      .then((ms) => setTest({ busy: false, msg: `✓ erreichbar, Antwort in ${ms} ms`, ok: true }))
      .catch((e) => setTest({ busy: false, msg: String(e), ok: false }));
  };
  return (
    <form
      className="lyr-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!url.trim()) return;
        lyrics.configure({ url: url.trim() });
        runTest();
      }}
    >
      <div className="lyr-row">
        <input
          className="lyr-input"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onBlur={() => url.trim() && url.trim() !== cfg.url && lyrics.configure({ url: url.trim() })}
          placeholder="http://127.0.0.1:8178"
          spellCheck={false}
          aria-label="Adresse des Whisper-Servers"
        />
        <button type="submit" className="mode-btn" disabled={test?.busy || !url.trim()}>
          Testen
        </button>
      </div>
      {test && <span className={`lyr-test ${test.ok ? "ok" : test.busy ? "" : "bad"}`}>{test.msg}</span>}
      <small className="set-hint">
        whisper.cpp-Server (<code>/inference</code>) oder OpenAI-kompatibel (Adresse endet auf <code>/v1</code>). Mit
        Docker: <code>docker compose up -d</code> in <code>tools/whisper-server</code>.
      </small>
      {cfg.url.trim().replace(/\/$/, "").endsWith("/v1") && (
        <label className="lyr-form">
          <span className="set-label">Modell</span>
          <input
            className="lyr-input"
            value={cfg.model}
            placeholder="whisper-1"
            onChange={(e) => lyrics.configure({ model: e.target.value })}
            spellCheck={false}
          />
        </label>
      )}
    </form>
  );
}

function Profile() {
  const { cfg } = useLyrics();
  const preset = presetOf(cfg);
  return (
    <div className={`lyr-form ${preset === "balanced" ? "" : "changed"}`}>
      <span className="set-label">
        Profil
        <small className="set-hint">
          {PRESETS.find((p) => p.id === preset)?.does ?? "Eigene Einstellung — unter „Erkennung“ von Hand angepasst"}
        </small>
      </span>
      <div className="set-seg" role="radiogroup" aria-label="Profil der Erkennung">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={preset === p.id}
            className={`mode-btn ${preset === p.id ? "active" : ""}`}
            title={p.does}
            onClick={() => lyrics.applyPreset(p.id)}
          >
            {p.label}
          </button>
        ))}
        {preset === null && (
          <button type="button" className="mode-btn active" role="radio" aria-checked disabled>
            Eigene
          </button>
        )}
      </div>
    </div>
  );
}

function RecordAll() {
  const { cfg } = useLyrics();
  const on = cfg.log === 2 && cfg.logAudio;
  return (
    <>
      <label className={`set-row set-row-toggle ${on ? "changed" : ""}`}>
        <input type="checkbox" checked={on} onChange={(e) => lyrics.recordAll(e.target.checked)} />
        <span className="set-label">
          Alles mitschneiden (Debug)
          <small className="set-hint">
            Ein Schalter für Protokoll auf „Debug“ und das Audio dazu. Rund 120 MB pro Stunde Musik — nach der
            Fehlersuche wieder ausschalten.
          </small>
        </span>
      </label>
      {on && !cfg.enabled && <p className="set-note">Schreibt erst mit, wenn Live-Lyrics an ist.</p>}
    </>
  );
}

function Log() {
  const { cfg } = useLyrics();
  return (
    <label className={`set-row set-row-select ${mark(cfg, "log")}`}>
      <span className="set-label">
        Mitschreiben
        <small className="set-hint">
          JSON Lines in <code>lyrics-log/</code> im App-Datenordner, eine Datei pro Tag (UTC): Song (mit
          Spotify-ID), Zeile mit ihrer Zeit im Song, Verzögerung, Pausen, geänderte Regler.
        </small>
      </span>
      <select className="src-select" value={cfg.log} onChange={(e) => lyrics.configure({ log: Number(e.target.value) })}>
        <option value={0}>Aus</option>
        <option value={1}>Zeilen</option>
        <option value={2}>Debug (jeder Whisper-Lauf, Synchron-Uhr, Media-Position)</option>
      </select>
    </label>
  );
}

function LogAudio() {
  const { cfg } = useLyrics();
  return (
    <label className={`set-row set-row-toggle ${mark(cfg, "logAudio")}`}>
      <input type="checkbox" checked={cfg.logAudio} onChange={(e) => lyrics.configure({ logAudio: e.target.checked })} />
      <span className="set-label">
        Audio mitschneiden
        <small className="set-hint">
          Was Whisper gehört hat, eine WAV-Datei pro Song (16 kHz mono, ~1,9 MB pro Minute) — zum Anhören und um
          einen Song mit anderen Reglern offline nachzuspielen (<code>lyrics_offline</code>, README). Ab 2 GB
          (etwa 17 Stunden) löscht vizzy die ältesten Mitschnitte.
        </small>
      </span>
    </label>
  );
}

function Takes() {
  const { cfg } = useLyrics();
  return (
    <label className={`set-row set-row-toggle ${mark(cfg, "takes")}`}>
      <input type="checkbox" checked={cfg.takes} onChange={(e) => lyrics.configure({ takes: e.target.checked })} />
      <span className="set-label">
        Pro Song mitschreiben
        <small className="set-hint">
          Was gehört wurde, mit der Zeit im Song — eine Datei pro Song in <code>lyrics-takes/</code>. Als grober
          Entwurf für Lyrics Helper. Songs, von denen weniger als 40 % oder weniger als 5 Zeilen gehört wurden,
          werden nicht aufgehoben.
        </small>
      </span>
    </label>
  );
}

function TakesUpload() {
  const { cfg } = useLyrics();
  const nh = useNewHelper();
  const connected = !!nh.status.baseUrl && nh.status.hasToken;
  return (
    <label className={`set-row set-row-select ${mark(cfg, "takesUpload")}`}>
      <span className="set-label">
        An Lyrics Helper senden
        <small className="set-hint">
          {connected
            ? "Wenn ein Song vorbei ist. Dort liegt die Aufnahme neben dem Song; vorhandener Text wird nie überschrieben."
            : "Lyrics Helper ist nicht verbunden — im Cockpit unter „new-helper“ URL und Token eintragen."}
        </small>
      </span>
      <select
        className="src-select"
        value={cfg.takesUpload}
        disabled={!connected}
        onChange={(e) => lyrics.configure({ takesUpload: Number(e.target.value) })}
      >
        <option value={0}>Nur von Hand</option>
        <option value={1}>Automatisch, wenn dort synchroner Text fehlt</option>
        <option value={2}>Automatisch, immer</option>
      </select>
    </label>
  );
}

const CONTROLS = {
  enabled: Enabled,
  whisper: Whisper,
  profile: Profile,
  recordAll: RecordAll,
  log: Log,
  logAudio: LogAudio,
  takes: Takes,
  takesUpload: TakesUpload,
} satisfies Record<string, () => ReactNode>;

export type LyricsControlId = keyof typeof CONTROLS;

export function hasLyricsControl(id: string): id is LyricsControlId {
  return id in CONTROLS;
}

export function LyricsControl({ id }: { id: LyricsControlId }) {
  const C = CONTROLS[id];
  // already on screen in the simple part of the tab
  const above = useShownAbove(`lyrics:${id}`);
  return above ? null : <C />;
}
