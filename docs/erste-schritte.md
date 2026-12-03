# vizzy — erste Schritte

Für alle, die vizzy einfach benutzen wollen. Du brauchst Windows 10 oder 11
und, für die Lyrics, eine Grafikkarte. Programmieren musst du nichts.

## 1 · Installieren

1. Die Datei `vizzy_…_x64-setup.exe` herunterladen und starten.
2. Windows warnt, weil vizzy nicht signiert ist: **Weitere Informationen →
   Trotzdem ausführen**.
3. vizzy starten und Musik anmachen, egal womit (Spotify, Browser, …). Das
   Bild bewegt sich sofort, vizzy hört einfach mit, was dein Rechner abspielt.

Kommt kein Bild in Bewegung: Zahnrad oben rechts → **Audio** → eine andere
Audio-Quelle wählen.

## 2 · Einrichten (in vizzy)

Beim ersten Start steht unten im Bild **„Neu hier? … einrichten“**. Ein Klick
öffnet die Liste. Später findest du sie unter Zahnrad → **Aktuell** →
**Einrichtung**. Alle drei Punkte sind freiwillig.

### Lyrics mitlesen

vizzy schreibt mit, was gesungen wird, und zeigt es im Bild.

1. **Whisper einrichten** klicken. vizzy lädt einmal rund 1,7 GB herunter. Du
   kannst abbrechen; beim nächsten Mal macht es dort weiter.
2. **Live-Lyrics** einschalten (oder die Taste `U`).

Nach ein paar Sekunden steht dort „Läuft · Vulkan · *deine Grafikkarte*“, und
der Text erscheint 1–3 Sekunden hinter der Musik.

- Steht dort **„Prozessor“**, hat Whisper keine passende Grafikkarte
  gefunden. Dann kommt der Text viel zu spät, und Live-Lyrics lohnen sich auf
  diesem Rechner nicht.
- Hat deine Grafikkarte wenig Speicher (unter 4 GB) oder ruckelt das Bild:
  das Modell **Sparsam** wählen.

### Spotify verbinden

Nicht nötig, damit vizzy den Song erkennt. Es bringt die Playlists für die
Regie, und nur mit Spotify lassen sich Aufnahmen an Lyrics Helper schicken.

Spotify verlangt dafür eine „Client-ID“. Am einfachsten: Lass dich von
dem, der dir vizzy gegeben hat, in seiner Spotify-App freischalten (dafür
braucht er die E-Mail-Adresse deines Spotify-Kontos) und trag die Client-ID
ein, die er dir schickt. Dann **Mit
Spotify verbinden** und im Browser bestätigen.

### Lyrics Helper verbinden

Kennt Lyrics Helper einen Song mit Zeiten, zeigt vizzy den Text pünktlich
statt hinterher.

1. In Lyrics Helper: Einstellungen → Verbundene Apps → einen Token anlegen
   (beginnt mit `nh_`).
2. In vizzy: die Adresse von Lyrics Helper und den Token eintragen →
   **Verbinden**.

## 3 · Benutzen

| Taste | |
|---|---|
| `F` | Vollbild |
| `U` | Lyrics an/aus |
| `←` `→` | anderes Bild |
| `R` | zufälliges Bild |
| `A` | automatisch wechseln |
| `H` | Bedienung ausblenden (für den Fernseher) |
| `E` | Einstellungen |
| `C` | Cockpit: was läuft, Spotify, Lyrics Helper |
| `?` | alle Tasten |

Alles Weitere steht in vizzy selbst: Zahnrad → **Aktuell** zeigt, was es gibt,
mit den Reglern dazu, und das Suchfeld oben findet jede Einstellung.

## Wenn etwas hakt

- **„Whisper startet nicht“**: In den Einstellungen unter Lyrics → Whisper
  steht der Grund. Meist hilft ein aktueller Grafiktreiber, dann **Noch einmal
  versuchen**.
- **Download bricht ab**: einfach noch einmal **Whisper einrichten**.
- **Lyrics sind Unsinn bei Instrumentals**: normal, Whisper rät dann. Das
  Profil **Akkurat** rät seltener.
