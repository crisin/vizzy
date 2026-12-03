// "Aufnahmen" in the Lyrics tab: the switch, the list of takes and their
// way to Lyrics Helper (PLAN-aufnahme.md).

import { useEffect } from "react";
import { Section } from "../ui/ParamRow";
import { useLyrics } from "./store";
import { LyricsControl } from "./controls";
import { useNewHelper } from "../regie/newHelper";
import { heardShare, takeState, takes, useTakes, useTakesUi, waiting, type TakeEntry } from "./takes";

const DAY = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : DAY.format(d);
}

function describe(e: TakeEntry): string {
  const t = e.take;
  const share = heardShare(t);
  const heard = share === null ? `${Math.round(t.heardMs / 60_000)} min gehört` : `${Math.round(share * 100)} % des Songs`;
  return [
    when(t.recordedAt),
    `${t.lines.length} Zeilen`,
    heard,
    t.clock === "media" ? null : "Zeiten nur grob (keine Wiedergabeposition)",
    {
      noSong: "ohne Titel und Künstler, bleibt lokal",
      unmatched: "Lyrics Helper findet den Song nicht",
      local: null,
      uploaded: `hochgeladen ${t.uploaded ? when(t.uploaded.at) : ""}`,
      changed: "seit dem Hochladen geändert",
    }[takeState(t)],
  ]
    .filter(Boolean)
    .join(" · ");
}

export function TakesSection({ offerUndo }: { offerUndo?: (msg: string, run: () => void) => void }) {
  const s = useLyrics();
  const list = useTakes();
  const ui = useTakesUi();
  const nh = useNewHelper();
  const connected = !!nh.status.baseUrl && nh.status.hasToken;
  const open = list.filter((e) => waiting(e.take)).length;
  useEffect(() => {
    void takes.refresh();
  }, []);

  const remove = (e: TakeEntry) => {
    void takes.remove(e).then((undo) => offerUndo?.(`Aufnahme „${e.take.title}“ gelöscht`, undo));
  };

  return (
    <Section id="lyrics.takes" title="Aufnahmen" badge={list.length ? String(list.length) : undefined}>
      <LyricsControl id="takes" />
      <LyricsControl id="takesUpload" />
      {ui.last && (
        <p className="set-note" role="status">
          Zuletzt, {when(ui.last.at)}: „{ui.last.title}“ {ui.last.sent ? "gesendet" : "nicht gesendet"} — {ui.last.why}
        </p>
      )}
      {list.length === 0 ? (
        <p className="set-note">
          Noch keine Aufnahme. Sie entsteht von selbst, sobald Lyrics an sind und ein Song zu einem guten Teil
          gelaufen ist.
        </p>
      ) : (
        <ul className="lyr-takes">
          {list.map((e) => (
            <li key={e.name} className="lyr-take">
              <span className="lyr-take-text">
                <span className="lyr-take-title">
                  {e.take.artist ? `${e.take.artist} – ${e.take.title}` : e.take.title}
                </span>
                <small className="set-hint">{describe(e)}</small>
                {ui.errors[e.name] ? (
                  <small className="set-hint lyr-take-error" role="alert">
                    {ui.errors[e.name]}
                  </small>
                ) : (
                  takeState(e.take) === "unmatched" && <small className="set-hint">{e.take.unmatched?.why}</small>
                )}
              </span>
              {takeState(e.take) !== "noSong" && (
                <button
                  type="button"
                  className="mode-btn"
                  disabled={!connected || !!ui.all || ui.busy[e.name] || takeState(e.take) === "uploaded"}
                  title={
                    !connected
                      ? "Lyrics Helper ist nicht verbunden"
                      : takeState(e.take) === "uploaded"
                        ? "Liegt schon in Lyrics Helper"
                        : e.take.spotifyId
                          ? "An Lyrics Helper senden — dort als Entwurf neben dem Song"
                          : "An Lyrics Helper senden — den Song findet es über Titel und Künstler"
                  }
                  onClick={() => void takes.upload(e.name)}
                >
                  {ui.busy[e.name]
                    ? "Lädt hoch …"
                    : { uploaded: "Hochgeladen", unmatched: "Nochmal versuchen" }[takeState(e.take) as string] ?? "Hochladen"}
                </button>
              )}
              <button
                type="button"
                className="mode-btn"
                title="Aufnahme löschen (mit Rückgängig)"
                aria-label={`Aufnahme ${e.take.title} löschen`}
                onClick={() => remove(e)}
              >
                Löschen
              </button>
            </li>
          ))}
        </ul>
      )}
      {ui.all && (
        <p className="set-note" role="status">
          Lädt hoch: {ui.all.done} von {ui.all.total}, davon {ui.all.sent} angekommen.
        </p>
      )}
      <div className="set-seg">
        {ui.all ? (
          <button type="button" className="mode-btn" onClick={() => takes.cancelAll()}>
            Abbrechen
          </button>
        ) : (
          open > 1 && (
            <button
              type="button"
              className="mode-btn"
              disabled={!connected}
              title={
                connected
                  ? "Alles senden, was noch nicht in Lyrics Helper liegt — nacheinander"
                  : "Lyrics Helper ist nicht verbunden"
              }
              onClick={() => void takes.uploadAll()}
            >
              Alle hochladen ({open})
            </button>
          )
        )}
        <button type="button" className="mode-btn" onClick={() => takes.openFolder()} disabled={s.demo}>
          Ordner öffnen
        </button>
      </div>
    </Section>
  );
}
