# Whisper eingebaut: Lyrics ohne Docker — Plan

Stand: 2026-11-18. Nichts davon umgesetzt, nichts gemessen. Schritt 0
entscheidet, ob der Plan so trägt.

**Ziel:** Wer vizzy installiert, schaltet Lyrics ein, wartet auf einen
Download und sieht Text. Kein Docker, kein Terminal, keine NVIDIA-Pflicht.
Der eigene Server (Docker, anderer Rechner, OpenAI-kompatibel) bleibt als
zweite Möglichkeit.

## Ausgangslage

Heute braucht `U` einen Server, den der Nutzer selbst hinstellt:
`tools/whisper-server` (Docker Desktop, NVIDIA-GPU, CUDA-Image), Adresse in
Einstellungen → Lyrics. `lyrics.rs` schickt das Fenster per HTTP an
`POST /inference` und weiß sonst nichts über den Server.

Was whisper.cpp fertig gebaut anbietet (Release `b5454`, v1.9.5):

| Paket | Größe | Taugt für uns |
|---|---|---|
| Windows x64, CPU | 8 MB | nur als Notnagel, zu langsam für `large-v3-turbo` |
| Windows x64, CUDA 12.4 | 653 MB | NVIDIA bis RTX 40xx; RTX 50xx braucht laut unserem Dockerfile CUDA 13 |
| Windows x64, CUDA 11.8 | 271 MB | ältere NVIDIA-Karten |
| Windows x64, Vulkan | gibt es nicht | — |
| macOS | nur `xcframework`, kein Server | — |

Für „läuft auf jeder Karte“ gibt es also nichts Fertiges. Wir bauen selbst.

## Entscheidungen

1. **Hilfsprozess, nicht eingebunden.** vizzy startet `whisper-server` als
   Kindprozess auf `127.0.0.1` und spricht weiter HTTP mit ihm. `lyrics.rs`
   (Worker, Filter, Profile, Offline-Test) bleibt, wie es ist. Ein Absturz
   oder Hänger von Whisper trifft das Bild nicht, und vizzys eigener Build
   braucht weder cmake noch ein GPU-SDK (CLAUDE.md, Regel 7). `whisper-rs`
   im Prozess wäre das Gegenteil in allen drei Punkten.
2. **Ein Build pro Betriebssystem.** Windows: Vulkan (NVIDIA, AMD, Intel,
   ohne Laufzeit-Pakete). macOS: Metal. Statisch gelinkt, also je eine
   Datei. Ohne GPU startet dieselbe Datei mit `--no-gpu`. Keine
   CUDA-Variante in v1.
3. **Nichts davon steckt im Installer.** Programm (einige MB) und Modell
   (rund 1,6 GB) werden beim Einrichten geladen, mit Fortschritt, und per
   SHA-256 gegen eine Liste im Code geprüft. Das Modell kommt von Hugging
   Face (wie heute im Docker-Entrypoint), das Programm aus einem
   GitHub-Release von `crisin/vizzy`.
4. **Ablage in `app_local_data_dir()/whisper/`**, nicht im App-Data-Ordner:
   unter Windows wandert der mit dem Profil, 1,6 GB gehören da nicht hin.
   Es sind keine Nutzerdaten, also auch nicht `store.rs`.
5. **Bestehende Einrichtungen bleiben.** `lyrics.json` bekommt
   `server: "builtin" | "custom"`. Eine vorhandene Datei ohne das Feld
   heißt `custom` (der Docker-Server läuft weiter), eine frische
   Installation beginnt mit `builtin`.

## Schritt 0 · Messen, bevor irgendwas gebaut wird

`whisper-server` v1.9.5 unter Windows mit Vulkan bauen
(`-DGGML_VULKAN=1 -DWHISPER_BUILD_SERVER=ON -DBUILD_SHARED_LIBS=OFF`,
braucht cmake und das Vulkan SDK auf dem Baurechner), auf einem zweiten
Port neben dem Docker-Server starten und mit dem Offline-Test
(`VIZZY_LYRICS_FILE`) und einer mitgeschnittenen `.wav` vergleichen:

- Zeit pro Anfrage (CUDA heute: ~200 ms bei 500 ms Schritt)
- kommen dieselben Zeilen heraus
- Bildrate von Milkdrop und einer 3D-Szene, während Whisper läuft (beide
  teilen sich die GPU)
- VRAM, Startzeit bis zur ersten Antwort
- dasselbe mit `large-v3-turbo-q5_0` (rund 0,55 GB) und einmal mit `--no-gpu`

**Trägt nicht, wenn** Vulkan auf der RTX 5070 deutlich über ~350 ms pro
Anfrage liegt oder das Bild sichtbar ruckelt. Dann: zusätzlich ein eigener
CUDA-13-Build für NVIDIA (größerer Download), Vulkan für alle anderen.

## Teil 1 · Rust: `whisper_local.rs`

**Zustand**, als Ereignis `whisper-local` ans Frontend:
`missing` · `downloading { what, doneBytes, totalBytes }` · `starting` ·
`running { backend, model }` · `failed { message }`.

**Laden.** `reqwest` mit `stream`, in eine `.part`-Datei, fortsetzbar per
`Range`, am Ende SHA-256 (`sha2` ist schon da), dann umbenennen. Abbrechbar.
Die Liste im Code nennt je Plattform URL, Größe und Hash des Programms und
je Modell dasselbe (Hugging Face mit fester Revision, nicht `main`).

**Starten.** Freien Port holen (`127.0.0.1:0` binden), dann
`whisper-server --host 127.0.0.1 --port N -m <modell> --flash-attn
--threads …`, dieselben Schalter wie `entrypoint.sh`. Bereit, sobald der
Port antwortet (das Modell lädt einige Sekunden). Schlägt der Start mit GPU
fehl, einmal mit `--no-gpu`; der Zustand sagt dann „CPU“.

- Windows: `CREATE_NO_WINDOW`, und ein Job-Objekt mit
  `KILL_ON_JOB_CLOSE`, damit kein Server übrig bleibt, wenn vizzy abstürzt.
- macOS: beim Beenden töten; ein übrig gebliebener Prozess wird beim
  nächsten Start über eine PID-Datei gefunden.

**Überwachen.** Endet der Prozess, neu starten, mit wachsender Pause,
höchstens dreimal; danach `failed` mit der letzten Zeile aus seinem Log.
Ausgabe nach `whisper/server.log` und in das Log der Dev-Brücke.

**Wann er läuft.** Nur solange Lyrics an sind und `server` auf `builtin`
steht; eine Minute nach dem Ausschalten endet er und gibt den VRAM frei.

**Anschluss an `lyrics.rs`.** Eine Stelle: der Worker fragt nach der
Basis-URL. Bei `builtin` kommt sie von `whisper_local`, sonst aus
`cfg.url`. Ist der eingebaute Server nicht bereit, wartet der Worker, statt
Fehler zu melden.

**Fehlt für eine Plattform der Eintrag in der Liste**, ist „Eingebaut“
ausgegraut mit Hinweis; der eigene Server geht immer.

## Teil 2 · Oberfläche

Alles an einem Ort: Einstellungen → Lyrics, der Abschnitt „Whisper-Server“
wird zu **„Whisper“**.

- Umschalter **Eingebaut | Eigener Server**. „Eigener Server“ zeigt das
  heutige Adressfeld mit Test, unverändert.
- **Noch nicht eingerichtet:** ein Satz, was passiert, die Modellwahl
  (*Standard* `large-v3-turbo`, rund 1,6 GB · *Sparsam*
  `large-v3-turbo-q5_0`, rund 0,55 GB) und der Knopf „Whisper einrichten“.
- **Lädt:** Fortschritt in MB, „Abbrechen“. Ein abgebrochener Download
  macht beim nächsten Mal weiter.
- **Läuft:** eine Zeile mit Punkt, etwa „Eingebaut · large-v3-turbo ·
  Vulkan · 210 ms“. „Modell entfernen“ löscht erst nach den üblichen 8
  Sekunden „Rückgängig“.
- **Fehler:** was los ist und was hilft („Keine GPU gefunden, Whisper läuft
  auf dem Prozessor und kommt nicht hinterher. Versuch das Modell
  *Sparsam*.“).
- **`U` ohne Einrichtung** zeigt einen Hinweis mit Sprung in den Abschnitt,
  nie einfach nichts (PLAN-ux, Prinzip 6).
- Eintrag in `src/news/news.ts` mit dem Umschalter als Regler; README: der
  Docker-Weg rutscht unter „eigener Server“.

## Teil 3 · Programme bauen und ablegen

- `tools/whisper-server/build-win.ps1` und `build-mac.sh`: whisper.cpp am
  festen Tag holen, bauen, Hash ausgeben. Von Hand pro Whisper-Version, CI
  gibt es nicht.
- Hochladen als Release `whisper-server-<version>` in `crisin/vizzy` (das
  Repo ist öffentlich, Releases gibt es noch keine). Hash und URL in die
  Liste im Code.
- whisper.cpp und die Modelle stehen unter MIT; ein Hinweis kommt nach
  Einstellungen → System → Über.

## Reihenfolge

| Schritt | Ergebnis |
|---|---|
| 0 | Vulkan-Build von Hand, Messung gegen Docker. Entscheidet über Vulkan allein oder Vulkan + CUDA 13 |
| 1 | `whisper_local.rs` startet und überwacht ein Programm und Modell, die von Hand im Ordner liegen; `lyrics.rs` nimmt dessen Adresse. `server` in `lyrics.json` |
| 2 | Download mit Hash, Fortsetzen, Fortschritt; Release mit dem Windows-Programm |
| 3 | Abschnitt „Whisper“ mit allen Zuständen, Hinweis bei `U`, News-Eintrag, README |
| 4 | macOS: Metal-Build, Start, Verhalten unter der Ad-hoc-Signatur |
| 5 | Einrichtungs-Übersicht im Lyrics-Tab: Whisper · Lyrics Helper · Spotify, je mit Zustand und Sprung zum Ort |

Nach Schritt 3 ist das Ziel unter Windows erreicht.

## Offen

- **Zwei GPUs im Laptop:** Welche nimmt Vulkan? Vermutlich braucht es eine
  Geräte-Auswahl oder zumindest eine Anzeige, welche läuft.
- **Kein Vulkan-Treiber** (`vulkan-1.dll` fehlt): Dann startet das Programm
  gar nicht erst, auch nicht mit `--no-gpu`. Ob das praktisch vorkommt und
  ob es dafür den CPU-Build von whisper.cpp als zweiten Download braucht,
  zeigt Schritt 0 auf einem Rechner ohne GPU-Treiber oder gar nicht.
- **macOS:** Ob ein zur Laufzeit geladenes Programm unter der gehärteten
  Laufzeit ohne Rückfrage startet, ist ungeprüft. Sonst wandert es dort als
  Ressource ins App-Bundle.
- **Mitliefern statt laden:** Das Programm ist klein und könnte im
  Installer stecken (eine Download-Quelle weniger, Version passt immer zur
  App). Dagegen: Es müsste bei jedem Build vorliegen, auch bei `npm run
  app`. Neu bewerten, wenn Schritt 2 hakt.
- **Wer sich die GPU teilt:** ComfyUI, ein lokales LLM oder ein Spiel
  nebenher. Whisper beim Backen pausieren? Später.
- **Qualität von `q5_0` auf Gesang** ist ungemessen (Schritt 0).
- **Updates:** Eine neue Liste im Code lädt das Programm neu; alte Modelle
  bleiben liegen, bis jemand sie entfernt.

## Nicht Teil dieses Plans

- Spotify ohne eigene Client-ID (die zweite Hürde beim Einrichten): eigene
  Frage, hängt an Spotifys Regeln für Apps im Entwicklungsmodus.
- Linux.
