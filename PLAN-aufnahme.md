# vizzy → Lyrics Helper: Lyrics mithören, später verfeinern — Plan

Stand: 2026-11-16. Schritt 1 und 2 (A1, A2 und die Liste aus A3, ohne Upload)
sind umgesetzt: `src-tauri/src/lyrics_take.rs`, `src/lyrics/takes.ts`. Live mit
Whisper noch nicht gemessen. Schritt 3 (B1: Modell `LyricsTake`, Migration,
`POST /integrations/vizzy/takes`) ist in Lyrics Helper committet. Schritt 4
(A3: Hochladen von Hand und automatisch) ist in vizzy umgesetzt, gegen den
echten Endpoint aber noch nicht gelaufen. Offen: Schritt 5 und 6 (Lyrics
Helper zeigt die Aufnahme und übernimmt sie).

**Ziel:** vizzy hört beim Musikhören ohnehin mit (Whisper). Für Songs, zu denen
Lyrics Helper noch keinen oder keinen synchronen Text hat, soll daraus ein
grober Entwurf mit Zeiten entstehen, der in Lyrics Helper landet und dort
verfeinert wird.

## Ausgangslage

Das Protokoll (`lyrics-log/YYYY-MM-DD.jsonl`) reicht dafür **noch nicht**:

| Braucht der Upload | Steht im Protokoll |
|---|---|
| welcher Song | nur als Anzeigetext `"Artist – Titel"`, an jeder Zeile und als `song`-Eintrag beim Wechsel. **Keine Spotify-ID**, keine Dauer |
| Zeit der Zeile **im Song** | nein. Nur die Uhrzeit, zu der die Zeile feststand (`t`), und wie weit sie hinterher war (`behindS`) |
| eine Aufnahme pro Song | nein, ein Tagesprotokoll über alle Songs, gemischt mit Debug-Einträgen |

Auf der anderen Seite: Ein `Song` in Lyrics Helper hängt an der `spotifyId`
(Pflichtfeld). Der Text liegt geteilt in `SongLyrics` mit `LyricsLine.timestampMs`,
Status `DRAFT / WORK_IN_PROGRESS / FINISHED`, und jede Änderung legt eine
`LyricsVersion` an. Die vizzy-Schnittstelle (`/integrations/vizzy`, API-Token)
kann bisher nur lesen.

## Grundsätze

1. **Eine Aufnahme überschreibt nie Text.** Sie ist Rohmaterial neben dem
   Song; übernommen wird in Lyrics Helper, von Hand, mit Vorschau.
2. **Das Protokoll bleibt, was es ist** (Debuggen, Optimieren). Die Aufnahme
   ist eine eigene, kleine Datei pro Song — das Protokoll bekommt nur die
   fehlenden Felder dazu.
3. **Nur Songs mit Spotify-ID** werden hochgeladen (v1). Twitch, YouTube und
   Co. bleiben lokal liegen. Seit Teil 3 reichen Titel und Künstler.
4. Upload läuft in Rust (`newhelper.rs`), das Token bleibt dort.

## Teil 1 · vizzy: Aufnahme pro Song

> **Stand 2026-11-16, anders als unten geplant:** Die Datei wird nicht erst
> beim Songwechsel geschrieben, sondern nach jeder neuen Zeile neu, sobald die
> Aufnahme die Schwelle erreicht hat — so geht beim Beenden nichts verloren.
> Die Schwelle misst **gehörtes Audio** (`heardMs`, Pausen zählen nicht) gegen
> die Songdauer, nicht die Spanne zwischen erster und letzter Zeile; die wäre
> nach einem Sprung ans Ende 100 %. Zeilen, die vor dem Songwechsel gesungen
> wurden und erst danach feststehen, landen nicht in der neuen Aufnahme. Auch
> Streams ohne Spotify-ID bekommen eine Aufnahme (nach einer Minute); sie
> bleiben lokal.

**A1 · Song-Infos an den Worker.** `lyrics_song` bekommt statt eines Textes
`{ artist, title, spotifyId, durationMs, positionMs }`. Das Frontend meldet
die Position zusätzlich bei jedem Sprung (Seek, Pause, Fortsetzen) nach. Der
Worker rechnet daraus pro Zeile: `startMs = Position jetzt − wie lange die
Zeile her ist` (`started_ago_s` gibt es seit S3), `endMs` ebenso.

- Ohne Media-Position (kein Spotify, kein SMTC): Zeit seit dem Songwechsel,
  markiert als `clock: "songchange"` — grob, aber besser als nichts.
- Im Protokoll stehen damit ab sofort `spotifyId`, `durationMs` im
  `song`-Eintrag und `startMs`/`endMs` an jeder `line`.

**A2 · Aufnahme-Datei.** Beim Songwechsel (und beim Beenden) schreibt der
Worker `lyrics-takes/<datum>_<zeit> <artist> – <titel>.json`:

```json
{
  "v": 1,
  "spotifyId": "…", "artist": "…", "title": "…", "durationMs": 215000,
  "recordedAt": "2026-11-16T19:02:11Z",
  "clock": "media",
  "coverage": { "fromMs": 4200, "toMs": 209800 },
  "engine": { "model": "large-v3-turbo", "language": "auto", "preset": "ausgeglichen" },
  "lines": [ { "text": "…", "startMs": 30120, "endMs": 33010, "repeat": false } ]
}
```

- `coverage` sagt, wie viel vom Song gehört wurde. Unter 5 Zeilen oder unter
  ~40 % Abdeckung wird nichts geschrieben (reingezappt, übersprungen).
- Ein Seek zurück ersetzt die Zeilen im neu gehörten Bereich.
- Schalter „Aufnahmen mitschreiben“, unabhängig vom Protokoll-Level.

**A3 · Hochladen.** Neuer Abschnitt „Aufnahmen“ im Lyrics-Tab: Liste der
Aufnahmen (Song, Datum, Abdeckung, Zeilen, Zustand: lokal / hochgeladen /
ohne Spotify-ID), je Zeile „Hochladen“, „Ordner öffnen“, Löschen mit Undo.

- Schalter **„Automatisch hochladen“** mit zwei Stufen: *nur wenn Lyrics
  Helper keinen synchronen Text hat* (Vorschlag als Standard) / *immer*.
  vizzy weiß das schon aus der Song-Abfrage (`lines` leer oder ohne Zeiten).
- Rust-Befehl `newhelper_upload_take(file)` → `POST /integrations/vizzy/takes`.
  Nach Erfolg wird die Datei als hochgeladen markiert, nicht gelöscht.

> **Stand 2026-11-16 zu A3:** „Hochgeladen“ steht in der Aufnahme-Datei selbst
> (`uploaded: { at, lines }`), nicht in einer eigenen Liste; das Feld geht
> nicht mit zu Lyrics Helper. Automatisch hochgeladen wird, wenn der Song
> vorbei ist (Ereignis `lyrics-take-done` vom Worker). Wird vizzy mitten im
> Song beendet, bleibt die Aufnahme lokal und wartet in der Liste auf den
> Knopf.

## Teil 2 · Lyrics Helper: annehmen und verfeinern

**B1 · Speichern.** Neues Modell `LyricsTake` (userId, spotifyId, songId?,
title, artist, durationMs, recordedAt, clock, coverage, engine, `lines Json`,
source `"vizzy"`). `POST /integrations/vizzy/takes` mit dem API-Token:
validiert, begrenzt die Größe (z. B. 500 Zeilen), legt den `Song` an, falls
es ihn noch nicht gibt (so wie beim Speichern aus Spotify), und behält pro
Nutzer und Song die letzten drei Aufnahmen. **`SongLyrics` wird nicht
angefasst.**

**B2 · Finden.** Auf der Song-Seite ein Hinweis „Aufnahme aus vizzy vom …
(92 % des Songs, 41 Zeilen)“. Dazu eine kleine Liste „Aufnahmen aus vizzy“
(Dashboard oder Einstellungen) mit allen offenen — das ist die
Verfeinern-Warteschlange.

**B3 · Übernehmen**, je nachdem, was der Song schon hat:

| Song hat | Angebot |
|---|---|
| keinen Text | **„Als Entwurf übernehmen“**: Zeilen + Zeiten werden zum Text, Status `DRAFT`, als neue Version. Weiter im normalen Editor |
| Text ohne Zeiten (z. B. von Genius eingefügt) | **„Nur die Zeiten übernehmen“**: Die gehörten Zeilen werden im vorhandenen Text gesucht (gleiche Wortähnlichkeit wie vizzys `syncCore`), Treffer bekommen ihre Zeit, der Text bleibt. Vorschau: x von y Zeilen getroffen |
| Text mit Zeiten | nur ansehen / vergleichen, nichts vorgeschlagen |

Der zweite Fall ist der wertvollste: sauberer Text aus dem Netz, Zeiten aus
vizzy, fertig sind synchrone Lyrics — und die spielt vizzy beim nächsten Mal
pünktlich ab (S3).

**B4 · Verfeinern.** Kein neuer Editor. Was die Übernahme hinterlässt, sind
normale Zeilen mit `timestampMs`; korrigiert wird mit `LyricsEditor` und dem
vorhandenen Zeitstempel-Werkzeug. Die Aufnahme bleibt als Vergleich daneben
sichtbar, bis sie verworfen wird.

## Reihenfolge

| Schritt | Wo | Ergebnis |
|---|---|---|
| 1 | vizzy | A1: Spotify-ID und Songzeiten im Protokoll. Für sich schon nützlich, klein |
| 2 | vizzy | A2: Aufnahme-Dateien, Schalter, Liste (noch ohne Upload) |
| 3 | Lyrics Helper | B1: Modell, Migration, Endpoint, Tests |
| 4 | vizzy | A3: Hochladen von Hand, dann automatisch |
| 5 | Lyrics Helper | B2 + B3 „Als Entwurf übernehmen“ |
| 6 | Lyrics Helper | B3 „Nur die Zeiten übernehmen“ |

Schritt 3 braucht eine Datenbank-Migration auf der Produktionsinstanz
(Railway deployt `feat/vizzy-integration` bei jedem Push automatisch).

## Offen

- **Mehrere Aufnahmen desselben Songs zusammenführen** (Zeilen, die in zwei
  Durchläufen gleich gehört wurden, sind verlässlicher). Erst mal: die mit
  der besten Abdeckung gewinnt.
- **Songs ohne Spotify-ID**: eingeplant als Teil 3, siehe unten.
- **Genauigkeit der Zeiten**: Whispers Segmentgrenzen liegen grob ±0,3–0,5 s
  daneben, die SMTC-Position zusätzlich. Für einen Entwurf reicht das; zu
  messen an einem Song, der in Lyrics Helper schon synchron ist.
- **Wem gehört die Aufnahme?** Der Text in Lyrics Helper ist geteilt. Die
  Aufnahme bleibt privat (pro Nutzer), erst die Übernahme macht sie zum
  geteilten Text.

## Teil 3 · vizzy ohne eigene Spotify-Verbindung (C1–C3 gebaut, 3.12.2026)

**Gebaut:** C1 (`TakeSongResolver` in Lyrics Helper, Reihenfolge: bekannter
Song → Hörverlauf → Bibliothek → Spotify-Suche), C2 und C3. Abweichungen vom
Plan unten: Der bekannte Song steht vorn, damit die Aufnahme dort landet,
wohin die Song-Abfrage per Titel zeigt; im Hörverlauf gewinnt bei mehreren
Veröffentlichungen die zeitlich nächste, eine Zeitgrenze gibt es nicht. Offen
ist C4.

**Ausgangslage:** Teil 1 und 2 waren gebaut, dazu in Lyrics Helper die
Inbox (`/inbox`) und das Sync-Protokoll (`/inbox/sync`). In der Praxis kam
trotzdem keine Aufnahme an, wenn vizzy nicht selbst mit Spotify verbunden
ist: Die `spotifyId` stammt nur aus der Web-API-Verbindung
(`src/regie/nowPlaying.ts`, `match?.trackId`), ohne sie kennt vizzy nur Titel
und Künstler aus der Windows-Mediensitzung. `take_body` in
`src-tauri/src/newhelper.rs` schickt solche Aufnahmen nicht ab („ohne
Spotify-ID, bleibt lokal“). Heute hilft nur: Spotify in vizzy verbinden.

**Ziel:** vizzy braucht keine Spotify-Verbindung. Lyrics Helper ordnet zu,
denn es hat den Spotify-Login des Nutzers und seinen Hörverlauf.

**C1 · Lyrics Helper: Zuordnen.** `POST /integrations/vizzy/takes` nimmt
`spotifyId` als optional an. Fehlt sie, wird in dieser Reihenfolge gesucht:

1. `PlayHistory` des Nutzers: gleicher Titel und Künstler (normalisiert wie
   im Song-Lookup), `playedAt` nahe an `recordedAt`.
2. Derselbe Titel und Künstler irgendwann im Hörverlauf oder in der
   Bibliothek, wenn es genau einen Treffer gibt.
3. Spotify-Suche mit dem Token des Nutzers, nur bei eindeutigem Treffer
   (Titel, Künstler und Dauer ±3 s).

Kein eindeutiger Treffer → `422` mit Grund. Das steht dann als Ablehnung im
Sync-Protokoll, statt dass die Aufnahme still liegen bleibt. Die Antwort nennt
die gefundene `spotifyId`. Tests für alle drei Stufen und für „mehrdeutig“.

**C2 · vizzy: ohne ID abschicken.** `take_body` verlangt keine `spotifyId`
mehr, sondern Titel und Künstler. Die ID aus der Antwort wird in die
Aufnahme-Datei geschrieben, damit ein zweiter Upload direkt trifft. Der
Status „ohne Spotify-ID, bleibt lokal“ fällt weg; neu ist „nicht zugeordnet“
mit dem Grund aus der Antwort. Streams ohne Titel und Künstler bleiben lokal.

**C3 · Altbestand.** In der Aufnahmen-Liste „Alle hochladen“ für die liegen
gebliebenen Aufnahmen, nacheinander und mit Zähler. Stufe 1 greift für alte
Aufnahmen nur so weit, wie der Hörverlauf zurückreicht; der Rest läuft über
Stufe 2 und 3.

**C4 · Später, falls nötig.** Zuordnung von Hand in der Inbox für das, was
C1 ablehnt. Dafür müsste Lyrics Helper nicht zugeordnete Aufnahmen
speichern können; `LyricsTake.songId` ist heute Pflicht, das wäre eine
Migration.

| Schritt | Wo | Ergebnis |
|---|---|---|
| 1 | Lyrics Helper | C1: Zuordnung im Endpoint, Tests |
| 2 | vizzy | C2: Upload ohne ID, neuer Status |
| 3 | vizzy | C3: „Alle hochladen“ |

Schritt 1 ist ohne Migration möglich und bricht nichts: Uploads mit ID laufen
wie bisher.
