# Whisper eingebaut: Lyrics ohne Docker — Plan

Stand: 2026-11-18, Branch `feat/whisper-builtin`. Schritt 0 bis 3 und die
Einrichtung für Neue (Teil 4) sind umgesetzt. In der App geprüft: vizzy
startet den Server selbst (bereit nach 1,7 s, „Vulkan · NVIDIA GeForce RTX
5070“), er transkribiert, und er endet mit vizzy, auch nach `taskkill /F`.
**Nicht geprüft:** der Download in der App (das Programm liegt noch in
keinem Release, siehe „Als Nächstes“), Zeilen bei laufender Musik mit dem
eingebauten Server, ein Rechner ohne NVIDIA-Karte, ein frisches Windows.
Offen: macOS (Schritt 4).

**Ziel:** Wer vizzy installiert, schaltet Lyrics ein, wartet auf einen
Download und sieht Text. Kein Docker, kein Terminal, keine NVIDIA-Pflicht.
Der eigene Server (Docker, anderer Rechner, OpenAI-kompatibel) bleibt als
zweite Möglichkeit. Der ganze Weg soll für Leute gangbar sein, die nicht
programmieren: **installieren → in der App einrichten → benutzen**.

## Ausgangslage

Bisher brauchte `U` einen Server, den der Nutzer selbst hinstellt:
`tools/whisper-server` (Docker Desktop, NVIDIA-GPU, CUDA-Image), Adresse in
Einstellungen → Lyrics. `lyrics.rs` schickt das Fenster per HTTP an
`POST /inference` und weiß sonst nichts über den Server.

Was whisper.cpp fertig gebaut anbietet (Release `b5454`, v1.9.5):

| Paket | Größe | Taugt für uns |
|---|---|---|
| Windows x64, CPU | 8 MB | nein, siehe Messung |
| Windows x64, CUDA 12.4 | 653 MB | NVIDIA bis RTX 40xx; RTX 50xx braucht laut unserem Dockerfile CUDA 13 |
| Windows x64, CUDA 11.8 | 271 MB | ältere NVIDIA-Karten |
| Windows x64, Vulkan | gibt es nicht | — |
| macOS | nur `xcframework`, kein Server | — |

Für „läuft auf jeder Karte“ gibt es also nichts Fertiges. Wir bauen selbst.

## Schritt 0 · Messung (erledigt)

whisper.cpp v1.9.5, Vulkan, auf der RTX 5070, mit dem Offline-Test
(`lyrics_offline`) und zwei mitgeschnittenen Songs aus dem Protokoll:

| | Zeit pro Anfrage (Median) | VRAM | Bemerkung |
|---|---|---|---|
| `large-v3-turbo`, Vulkan | 165–180 ms | ~1,8 GB | CUDA im Docker lag bei ~200 ms |
| `large-v3-turbo-q5_0`, Vulkan | 213 ms | ~0,8 GB | weniger Zeilen fest geworden (42 statt 55 bei einem Song) |
| `large-v3-turbo-q5_0`, Prozessor | 18 s | — | unbrauchbar |
| `base`, Prozessor | 1,2 s | — | zu langsam, und der Text taugt nichts |

- Die erste Anfrage nach dem Start dauert 1–5 s (Shader), danach nicht mehr.
- **Ein Vulkan-Build reicht**, eine CUDA-Variante bringt hier nichts.
- **Der Prozessor ist kein Ausweg.** Ohne brauchbare Grafikkarte gibt es
  keine Live-Lyrics; die Einstellungen sagen das, statt ein CPU-Modell
  anzubieten.
- *Sparsam* spart Speicher, keine Zeit.
- Nicht gemessen: die Bildrate von Milkdrop, während Whisper rechnet. Mit
  CUDA lief beides nebeneinander; ob Vulkan sich anders verhält, zeigt der
  erste Abend mit Musik.

## Entscheidungen

1. **Hilfsprozess, nicht eingebunden.** vizzy startet `whisper-server` als
   Kindprozess auf `127.0.0.1` und spricht weiter HTTP mit ihm. `lyrics.rs`
   (Worker, Filter, Profile, Offline-Test) bleibt, wie es ist. Ein Absturz
   oder Hänger von Whisper trifft das Bild nicht, und vizzys eigener Build
   braucht weder cmake noch ein GPU-SDK (CLAUDE.md, Regel 7).
2. **Ein Build pro Betriebssystem.** Windows: Vulkan, statisch gelinkt,
   ohne OpenMP (sonst verlangt die Datei `VCOMP140.DLL`, die ein frisches
   Windows nicht hat). Einzige Abhängigkeit: `vulkan-1.dll`, die jeder
   Grafiktreiber mitbringt. macOS: Metal (offen).
3. **Nichts davon steckt im Installer.** Programm (46 MB) und Modell
   (1,6 GB oder 0,57 GB) werden beim Einrichten geladen, mit Fortschritt,
   fortsetzbar, und per SHA-256 gegen die Liste in `whisper_local.rs`
   geprüft. Das Modell kommt von Hugging Face (feste Revision), das Programm
   aus einem GitHub-Release von `crisin/vizzy`.
4. **Ablage in `app_local_data_dir()/whisper/`**, nicht im App-Data-Ordner:
   unter Windows wandert der mit dem Profil.
5. **Bestehende Einrichtungen bleiben.** `lyrics.json` hat jetzt
   `server: "builtin" | "custom"` und `localModel`. Eine vorhandene Datei
   ohne `server` heißt `custom`, eine frische Installation beginnt mit
   `builtin`.
6. **Mehrere GPUs sind kein Thema** (Entscheidung vom 18.11.): Whisper
   nimmt Vulkan-Gerät 0. Auf dem Entwicklungsrechner ist das die RTX 5070
   vor der eingebauten AMD-Grafik.

## Teil 1 · Rust: `whisper_local.rs` (erledigt)

- **Zustand** als Ereignis `whisper-local`: `unsupported` · `missing` ·
  `stopped` · `starting` · `running` · `failed`, dazu `backend`, das geladene
  Modell, ein laufender Download und was installiert ist.
- **Laden** (`whisper_local_setup`): Programm, dann Modell; `.part`-Datei,
  `Range` zum Fortsetzen, SHA-256, umbenennen. Abbrechen lässt die
  `.part`-Datei liegen.
- **Starten:** freier Port, dieselben Schalter wie `entrypoint.sh`,
  `CREATE_NO_WINDOW`, Ausgabe nach `whisper/server.log`. Bereit, sobald der
  Port antwortet. Stirbt der Prozess, bevor er je antwortet, geht der
  nächste Versuch mit `--no-gpu`; die Einstellungen warnen dann.
- **Mit vizzy enden:** Job-Objekt mit `KILL_ON_JOB_CLOSE` (Windows), dazu
  `RunEvent::Exit`.
- **Überwachen:** endet der Prozess, neu starten, höchstens dreimal, dann
  `failed` mit der letzten Zeile aus seinem Log.
- **Wann er läuft:** solange der Lyrics-Worker ihn will (`want`, jeden
  Takt); eine Minute danach endet er und gibt den Speicher frei.
- **Anschluss an `lyrics.rs`:** eine Stelle. Bei `builtin` kommt die Adresse
  von `whisper_local`; ist der Server nicht bereit, wartet der Worker und
  verwirft das Audio, statt Fehler zu melden.
- Tests: Download frisch, fortgesetzt, mit falscher Prüfsumme, abgebrochen;
  Backend aus dem Log; „installiert“ heißt vollständig.

## Teil 2 · Oberfläche (erledigt)

Einstellungen → Lyrics → **Whisper** (`lyrics:whisper` in `controls.tsx`):

- Umschalter **Eingebaut | Eigener Server**; „Eigener Server“ ist das
  bisherige Adressfeld mit Test.
- Modellwahl *Standard* / *Sparsam* mit Größe und „geladen“.
- **Whisper einrichten · lädt 1,7 GB** → Fortschritt, „Abbrechen“.
- Läuft: „Läuft · Vulkan · *Karte* · 180 ms pro Durchlauf“. Auf dem
  Prozessor: eine Warnung, dass das zu langsam ist.
- Fehler: der Grund und „Noch einmal versuchen“.
- „*Modell* entfernen“ löscht erst nach den 8 Sekunden „Rückgängig“.
- **`U` ohne Einrichtung** zeigt im Bild „Whisper ist noch nicht
  eingerichtet · Einstellungen öffnen“, beim Laden den Fortschritt.
- News-Eintrag, Suche, README.

## Teil 3 · Programm bauen und ablegen

- `tools/whisper-server/build-win.ps1` baut und nennt Größe und Hash
  (erledigt; braucht cmake und das Vulkan SDK).
- **Offen: hochladen.** Die Datei liegt lokal in
  `..\vizzy-build\out\whisper-server-1.9.5-vulkan-win-x64.exe`; die Liste in
  `whisper_local.rs` erwartet sie unter
  `github.com/crisin/vizzy/releases/download/whisper-server-1.9.5/`. Bis
  dahin läuft „Whisper einrichten“ nur dort, wo das Programm von Hand im
  Ordner liegt.
- whisper.cpp und die Modelle stehen unter MIT; der Hinweis unter
  Einstellungen → System → Über fehlt noch.

## Teil 4 · Für Leute, die nicht programmieren (erledigt bis auf den Installer)

**Installieren.** `npm run release` baut `vizzy_…_x64-setup.exe`; die Datei
weitergeben (oder als Release ablegen). Der Weg von dort steht in
[`docs/erste-schritte.md`](docs/erste-schritte.md), ohne Entwicklerwörter.

**In der App einrichten.** Zahnrad → *Aktuell* beginnt mit **Einrichtung**
(`src/setup/SetupGuide.tsx`): Lyrics, Spotify, Lyrics Helper, je mit „offen“
oder „eingerichtet“, einem Satz wozu, und demselben Block, der an seinem
festen Platz steht (Lyrics-Tab, Cockpit). Kein zweiter Ort, ein Schaufenster
wie die Nachrichten darunter (PLAN-ux, Prinzip 2). Eine frische Installation
zeigt einmal unten im Bild „Neu hier? … einrichten“.

**Spotify bleibt die Hürde.** Jeder braucht eine Client-ID. Für zwei
Freunde reicht: sie in der eigenen Spotify-App unter „User Management“
eintragen und ihnen die Client-ID schicken; der Spotify-Block sagt das
jetzt. Eine eingebaute ID wäre der nächste Schritt, hängt aber an Spotifys
Regeln für Apps im Entwicklungsmodus (ungeprüft).

## Reihenfolge

| Schritt | Ergebnis | Stand |
|---|---|---|
| 0 | Vulkan-Build, Messung | erledigt |
| 1 | `whisper_local.rs` startet und überwacht; `lyrics.rs` nimmt dessen Adresse | erledigt, in der App geprüft |
| 2 | Download mit Hash, Fortsetzen, Fortschritt | erledigt, nur in Tests geprüft |
| 2b | Release mit dem Programm hochladen | **offen** |
| 3 | Abschnitt „Whisper“, Hinweis bei `U`, News, README | erledigt, im Browser-Demo geprüft |
| 3b | Einrichtung für Neue, `docs/erste-schritte.md` | erledigt, im Browser-Demo geprüft |
| 4 | macOS: Metal-Build, Start, Verhalten unter der Ad-hoc-Signatur | offen |

## Als Nächstes

1. Release `whisper-server-1.9.5` anlegen und die Exe hochladen, dann in
   der App einmal den ganzen Weg gehen (Ordner `whisper` vorher leeren).
2. Ein Abend mit Musik: kommen die Zeilen, ruckelt das Bild?
3. Installer bauen und auf einem zweiten Rechner ausprobieren, am besten
   einem ohne NVIDIA-Karte.

## Offen

- **Kein Vulkan-Treiber** (`vulkan-1.dll` fehlt, etwa in einer VM): Das
  Programm startet gar nicht. Die Einstellungen zeigen dann „Whisper startet
  nicht“ mit der Meldung von Windows. Ob das verständlich genug ist, zeigt
  der erste Fall.
- **Schwache und eingebaute Grafik** (Intel, ältere AMD): läuft laut
  whisper.cpp, wie schnell, ist ungemessen.
- **macOS:** Ob ein zur Laufzeit geladenes Programm unter der gehärteten
  Laufzeit ohne Rückfrage startet, ist ungeprüft. Sonst wandert es dort als
  Ressource ins App-Bundle.
- **Wer sich die GPU teilt:** ComfyUI, ein lokales LLM oder ein Spiel
  nebenher. Whisper beim Backen pausieren? Später.
- **Updates:** Eine neue Liste im Code lädt das Programm neu; alte Modelle
  bleiben liegen, bis jemand sie entfernt.

## Nicht Teil dieses Plans

- Spotify ohne eigene Client-ID.
- Linux.
