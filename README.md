# vizzy

Audio visualizer for Windows and macOS: Tauri 2, Rust core for
audio capture + DSP, web frontend for rendering.

See [PLAN.md](PLAN.md) for the roadmap and [Status](#status) for what of
it and of the `PLAN-*.md` files is built.

## Features

- **Sources**: system loopback (any output device), single apps
  (e.g. only Spotify — Windows process loopback / macOS process taps),
  mic/line-in. Auto-fallback when a device disappears.
- **Analysis** in Rust: FFT (64 log bands), beat detection
  (bass-weighted spectral flux, adaptive threshold), BPM estimation.
- **Modes**: bars, radial, scope, spectrogram, Milkdrop (107 Butterchurn presets with
  blend + beat-driven auto-switching) and thirteen 3D scenes (three.js):
  orb, terrain, tunnel, bars3d, gyro, procedural noise blob, nested
  cubes, blocky critters, surf, flora, parallax, morph, and your own
  glTF/GLB/ZIP models with a thumbnail library (IndexedDB) and a
  bass/beat-driven explode effect.
- **Preset library** (`L`): every Milkdrop preset as a card with a
  generated preview — a still, or a 12-frame clip that tells the same
  story for each preset (quiet → loud → drop → later → two tweak
  variants), so they compare at a glance. The selected or hovered preset
  runs live in a large tile on the side, fed the real audio; a variant
  frame can be tried there and applied with its tweaks. Previews render
  in the background while the library is open (a few ms per frame, so the
  main picture keeps running) and are cached in IndexedDB per preset
  content, so an edited preset gets a fresh one. Search covers name,
  author and tags; filters for favourites, curated, own, quarantined.
- **Tags**: free labels on presets, set in the library (Ctrl/Shift-click
  for many at once), live with `T` (a chip bar over the picture, `1`–`9`
  toggle) or in code (`src/milkdrop/tagSeeds.ts`, `tags` on curated
  presets — defaults the user's own tags override). Stored in `tags.json`
  in the app data directory. The library's "Rotation" bar restricts ←/→,
  random and auto to presets with given tags (any/all). Three groups mean
  something to the auto-switch: energy (`ruhig`/`mittel`/`hoch`), song
  section (`intro`/`build`/`drop`/`break`/`outro`) and `nie-auto`. With
  "Auswahl nach Tags" on (Settings → Automatik), the auto-switch weights its
  draw towards presets whose energy matches the smoothed level of the
  track (adaptive, so a quiet album still spans all three) and whose
  section tag matches what just happened — energy jumping up at a section
  boundary asks for `drop`, falling for `break`, the first half minute
  after silence for `intro`. Recently played presets are pushed down. The
  debug HUD shows the level and why the last preset was chosen. The
  preview generator measures motion and brightness and offers an energy
  tag per preset as a dashed suggestion.
- **Trap-proof presets**: Butterchurn compiles preset equations to WASM,
  where a float→int conversion of NaN traps. A build-time patch
  (`vite.config.ts`) switches it to the saturating instruction, the way
  original Milkdrop behaves. A preset that still fails three times is
  quarantined (⛔) and left out of the rotation until picked by hand.
- **Layer B** (`B`, ⋯ menu, `Shift+B` / Settings → Bild → Layer B): a second
  Milkdrop preset on its own canvas over the first, mixed by blend mode and
  opacity. Each layer can listen to all, only the bass or only the highs
  (split on the waveform Butterchurn analyses); B has its own level and
  render scale and can follow the auto-switch one bar after A. A/B swap,
  and good mixes can be kept as named "Kombis" (`combos.json`).
- **Preset studio** (`P`, ⋯ menu, or from the library): *Anpassen* bends the
  base values with sliders (zoom, decay, wave, colour — what used to be
  "Tweaks"); beyond that, own presets are
  made of *parts* — base values, init/frame/pixel equations, warp and comp
  shaders, four waves, four shapes — each taken from any other preset or
  written inline. *Bausteine* builds mashups by picking parts (or rolling
  them); *Code* edits the EEL and shader text with live reload and shows
  compile errors, shader errors with line numbers included; *Remix* mutates
  (base values, optionally the decimal constants in the code) or crosses
  with a partner and probe-renders every child, dropping the ones that
  trap, stay black or flat; *KI* lets a local model (Ollama, LM Studio,
  llama.cpp — any OpenAI-compatible server) edit the draft from an
  instruction. Presets are JSON files in `<app data>/presets/`, polled, so
  an edited file reloads in place; each remembers its lineage, shown as a
  family tree in the library.
- **Breeding** (Settings → Automatik → Zucht-Anteil): the auto-switch now and
  then plays a fresh mutation of the preset it picked. `+` keeps a child as
  an own preset, `-` drops it and moves on; both also rate presets (−3..3),
  and the auto-switch favours what you rated up.
- **Dev bridge** (Settings → App): a token-protected HTTP endpoint on
  127.0.0.1 through which Claude Code (or any script) can preview a preset
  JSON — image plus compile errors —, play it, save it and read the log.
  See [docs/bridge.md](docs/bridge.md).
- **Milkdrop in 3D**: the playing preset as background behind any 3D scene,
  and inside the parallax and morph pictures as light, distortion or
  reflection — weighted by depth in the parallax scene, so the foreground
  can dance while the distance stays calm.
- **Parallax**: a still image unfolded into 2.5D by a depth map and then
  moved by the audio — bass breathes the relief open, the beat kicks the
  camera, the spectrum ripples bottom (bass) to top (treble) through the
  picture. Without a depth map the scene falls back to a crude depth
  guessed from the picture itself — usable, but visibly flatter. Images
  and depth maps persist in the same IndexedDB library.
- **Morph grid**: N variants of the *same* picture, treated as coordinates
  rather than as a sequence. The horizontal axis is timbre (spectral
  centroid), the vertical one is energy; the music moves a cursor across
  that surface and the picture is the blend of the four variants around
  it. Nothing loops, because there is no sequence to loop. Load the
  variants as a multi-selection (ordered by filename, so a ComfyUI batch
  lands in order) — bake them with the same seed and a varying
  prompt mix, so they share composition and differ in mood.
  Three blend modes: weighted mean, per-pixel dissolve, and brightest
  channel wins; both axes have their own gain and can be switched off.
- **ComfyUI bake** ("Backen ✨", in both scenes): vizzy hands the selected
  image to a locally running ComfyUI and keeps what comes back — one
  image becomes a parallax depth map, a batch becomes a morph set in
  output order. Address and workflows are editable in the panel; a
  workflow is ComfyUI's own API-format JSON with the placeholder
  `__VIZZY_INPUT_IMAGE__` where the input image goes, so whatever nodes
  you have can be swapped in. A variant bake runs the workflow once per
  grid cell with `__VIZZY_X__` and `__VIZZY_Y__` replaced by that cell's
  coordinates — as bare numbers, so they work inside a prompt
  (`(golden hour:__VIZZY_X__)`) or as a node input (`"denoise":
  "__VIZZY_Y__"`, quotes and all: they fall away with the token, so the
  node gets a number and the template still parses while you edit it).
  Grid size and the range of each axis are set in the panel. One run per
  cell rather than one batched run, because a batch shares its
  conditioning: its outputs differ only by noise, which gives a coherent
  but *unordered* set — and the grid's axes only mean something if the
  order does. Keep the seed in the workflow fixed so the variants share a
  composition.

  Both axes are crossfades between opposed prompts (`ConditioningAverage`),
  never a weight scaled inside one sentence: measured against a real
  ComfyUI, a weight on a sub-phrase at a denoise low enough to keep the
  composition baked nine near-identical pictures.

  Two variant templates, switchable in the panel:

  | | Needs | Holds the frame | Per cell (RTX 5070) |
  |---|---|---|---|
  | **Qwen-Image-Edit 2511** (default) | UNET + CLIP + VAE + the 4-step Lightning LoRA | by construction | ~26 s |
  | **SDXL img2img** | one SDXL checkpoint | via a low `denoise` | ~12 s |

  The default is the heavier one on purpose: a bake runs once and is then
  played forever. img2img destroys the picture and rebuilds it from a
  prompt, so "low enough to keep the frame" fights "high enough to change
  the mood"; an edit model takes the picture as a *condition* and performs
  an instruction on it, so individual rocks in a river stay put while the
  light changes completely. Its two axes are a bilinear blend of four
  corner *instructions* — X across each row, then Y between the rows, which
  is what the morph shader does with the finished frames, one stage
  earlier. A depth map takes about a second either way.

  Two things to expect from the Qwen template. Its first two or three cells
  are much slower than the rest (68 s, 97 s, 272 s, then a steady 26 s on a
  12 GB card): the models load, and the four corner conditionings are
  computed once and then served from ComfyUI's cache, since only the blend
  weights change from cell to cell. And the blend is not perceptually
  linear — at `x = 0.5` the picture already sits close to the warm pole, so
  the cold end lives in roughly the first third of the axis. Widening the
  grid helps more than widening the range.

  Both defaults use core nodes only (ComfyUI 0.44+): depth is Depth
  Anything 3 and wants
  [its weights](https://huggingface.co/Comfy-Org/Depth-Anything-3) in
  `models/geometry_estimation/`; variants load an SDXL photo checkpoint by
  name (`DEFAULT_CHECKPOINT` in `src/comfy.ts`), and a name is all it is —
  point vizzy at a ComfyUI that has a different one and the workflow field
  in the panel is where you say so. `/object_info` on the server lists what
  it has. The HTTP work runs in Rust because ComfyUI serves no CORS headers
  unless started with `--enable-cors-header`. The client has an opt-in test
  suite against a real server:
  `VIZZY_COMFY_URL=http://127.0.0.1:8188 cargo test --test comfy_live --
  --ignored` — it skips without the variable.
- **Live lyrics** (`U`): a local Whisper transcribes what is playing, from
  the captured audio itself, and the stage shows it as subtitles. `src-tauri/src/lyrics.rs` sends
  a sliding window (up to 12 s) to the server every half second; a line
  counts once two runs agree on it, everything newer is the tentative tail.
  **Built-in Whisper** (`src-tauri/src/whisper_local.rs`, `PLAN-whisper.md`):
  Settings → *Lyrics* → *Whisper einrichten* downloads whisper.cpp's server
  (a Vulkan build, so any GPU vendor; 46 MB) and a model (`large-v3-turbo`,
  1.6 GB, or its `q5_0` quantisation, 0.57 GB) into
  `<app_local_data>/whisper/`, checked by SHA-256; vizzy then starts the
  server on a free local port whenever lyrics are on, restarts it if it
  dies and stops it a minute after lyrics go off. Measured on an RTX 5070:
  ~180 ms per request, ready 2 s after the start. Windows x64 only so
  far; elsewhere the settings say so and the own server remains. The build comes from
  `tools/whisper-server/build-win.ps1`, which clones and builds whisper.cpp
  in a scratch folder *next to* the repository (`..\vizzy-build` unless
  `-Out` says otherwise; not part of the repo), and puts the exe into its `out\` folder.
  **Own server** instead: `cd tools/whisper-server && docker compose up -d`
  (whisper.cpp with CUDA, port 8178), or anything OpenAI-compatible; a
  `lyrics.json` from before the built-in server keeps using its own.
  Settings → *Lyrics* has the
  switch, built-in or own server (address with a connection test), language and prompt,
  how the text looks (position, size, lines, style, animation, fade-out,
  loudness pulse, a stats line) and every engine knob (step, window,
  agreement, silence, filters), with three profiles (*Schnell*,
  *Ausgeglichen*, *Akkurat*) — the knobs live in `lyrics.json` and apply
  on the next step. Lines also go to the dev bridge's `GET /log`. In the
  browser preview a demo stream with invented lines stands in.
  Placement static, random per line, drifting, jumping per bar or
  following the sung pitch; backgrounds (gradient band, darkening, frosted
  glass); waves from the text on new lines, on the beat or on syllables;
  blend modes with the picture, text that warps with the level, and a
  "nudge Milkdrop" option that briefly boosts its audio input on every line.
  The tentative tail has its own look and can stand apart from the lines.
  **Reactions** (Settings → Automatik): the worker flags lines the song had
  before, so vizzy knows when the chorus comes back; that, singing starting
  after an instrumental and an instrumental starting can change the picture
  (through the auto-switch, so the Regie keeps priority), add layer B for
  the chorus or nudge Milkdrop. Words can also appear one per eighth note.
  **Synced lyrics**: when Lyrics Helper has timed lines for the song
  (`/integrations/vizzy/song` → `lines`), the overlay shows those on time
  with the next line as a preview; Whisper keeps running as the clock —
  each line it hears is located in the synced text and corrects the media
  position (or stands in for a missing one). Settings → Lyrics → Text-Quelle.
  Checks: `node src/lyrics/syncCore.test.ts`.
  **Transcript log** (Settings → Lyrics → Protokoll): JSON Lines in
  `<app_data>/lyrics-log/YYYY-MM-DD.jsonl` (UTC), each entry with `t`,
  `song` and `kind` — `session`, `song` (with `spotifyId`, `durationMs`),
  `line` (text, `behindS`, `inferMs`, `windowS`, and its place in the song:
  `startMs`, `endMs`, `clock`), `pause`, `config`, `error`; at the debug level
  also `run` for every request (Whisper's raw segments with
  `avgLogprob`, what the filters kept, what was committed), `position`
  (the media position the worker was told: song change, seek, pause),
  `helper` (the timed text Lyrics Helper has for the song), `match` (a heard
  line located in that text or not, and the clock offset before and after),
  `show` (a synced line went on screen) and `event` (refrain, voice on/off).
  Optionally the audio Whisper heard, one `.wav` per song (16 kHz mono,
  16 bit, ~1.9 MB per minute), which plays anywhere and replays with the
  offline test below. *Alles mitschneiden (Debug)* switches both on
  at once.
  **Takes** (Settings → Lyrics → Aufnahmen): what was heard during one
  song, as one JSON file in `<app_data>/lyrics-takes/` — Spotify id, lines
  with `startMs`/`endMs` in the song, how much of the song was heard. Rough
  lyrics to refine in Lyrics Helper (`PLAN-aufnahme.md`). A song heard for
  less than 40 % or five lines leaves no file. Each take can be sent to
  Lyrics Helper from the list, or by itself when its song is over (never,
  only where Lyrics Helper has no synced lyrics, or always); it lands there
  next to the song and never replaces lyrics. A take without a Spotify id (vizzy is not connected
  to Spotify itself) goes up with title and artist, and Lyrics Helper finds
  the song; what it cannot place says why in the list. *Alle hochladen*
  sends everything that is not there yet. Takes with neither (streams) stay
  local.
- **Overlay mode** (`O`, ⋯ menu, Settings → App): vizzy covers the
  whole monitor, see-through (adjustable opacity) and click-through, always
  on top — the PC stays usable underneath. Optionally only the lyrics
  (karaoke over the desktop). While clicks pass through vizzy has no focus,
  so the way out is the system-wide **Ctrl+Alt+V**; **Ctrl+Alt+↑/↓** sets
  the opacity. Never persisted: a restart is always a normal window.
  `src-tauri/src/overlay.rs`, the window is created transparent. macOS:
  on top and click-through, but not see-through (needs the private API).
- **Singing voice** as a modulation source (`src-tauri/src/voice.rs`): per
  FFT bin of the vocal band the analyzer keeps what sits dead centre in the
  stereo image (a vocal remover in reverse); its level, a sung/not-sung
  gate and the pitch (YIN on that centre signal) come with every frame.
  Settings → Audio → Listener: source *Stimme*, *Gesang an/aus* or
  *Tonhöhe* routes them onto any parameter; the debug HUD (`D`) shows them.
  Measured against Demucs-separated vocals on four songs: the gate is
  right 65–84 % of the time, the pitch within a semitone 59–87 %. Without
  stereo (macOS capture is mono) it falls back to the vocal band level.
  Calibration: `VIZZY_VOICE_FILE=song.s48 VIZZY_VOICE_CSV=out.csv cargo
  test --lib voice_features -- --ignored`.
- **Mouse camera** in 3D (orbit/zoom/pan, double-click to reset),
  **parameter editor** for every visualization, toggleable BPM badge —
  everything persists across restarts, global reset included.
- **Rendering settings** (Settings → Bild → "Rendering"): render resolution as %
  of native and an FPS limit — turn resolution down for smooth fullscreen
  Milkdrop on weak/integrated GPUs (retina fullscreen is 4× the pixels).

### Using it

Three levels, three kinds of window (see [PLAN-ux.md](PLAN-ux.md)):

- **Stage** — the toolbar over the picture: the song chip (what plays, or
  the audio source; click: cockpit), `Milkdrop | 3D | Klassisch ▾`, ⚙ and
  one ⋯ menu (help, fullscreen, presentation, overlay, lyrics, preset
  actions), and for Milkdrop `‹ preset ›` (click: library) · ☆ · Auto ·
  Library; for 3D `‹ scene ›` plus the scene's own actions. The tempo badge
  only shows once there is a tempo. The toolbar hides itself after a few
  seconds; `H` keeps it away for good (presentation mode).
- **Side panels** — settings on the right (Aktuell, Klang, Bild, Automatik,
  Lyrics, Verbindungen, App), cockpit on the left (`C`). The picture keeps
  running and the toolbar moves out of their way. *Verbindungen* holds
  everything that is set up once: which player to follow, Spotify, Lyrics
  Helper, Whisper.
- **Einfach | Alles** — the switch in the settings head. *Einfach* (the
  default) shows a few controls per tab, among them "vibes" that set many
  values at once (lyrics look *Dezent / Karaoke / Show*, switch tempo
  *Ruhig / Normal / Wild*, quality *Flüssig / Ausgewogen / Schön*); the
  rest of the tab waits under *Mehr Einstellungen*. *Alles* shows every
  control. Which controls are simple is one list in `src/ui/Detail.tsx`.
- **Large view** — "⇤ Groß" in the drawer's head (or dragging its edge
  past 760 px) turns the side panel into a wide one: the tabs become a
  navigation on the left, the content flows in columns and *Bild* lists the
  parameters of every scene, not only the running one. The picture keeps
  running beside it. "≠ Geändert" shows, in any tab and either size, only
  what differs from its default.
- **Search** — the field at the top of the settings drawer finds every
  control by its name or explanation and shows it right there, adjustable,
  under a link to its fixed place (also parameters of scenes that are not
  running). Esc clears the field.
- **Einrichtung** — at the top of *Aktuell*: Whisper, Spotify and Lyrics
  Helper with their state, each the same block as at its fixed place
  (`src/setup/SetupGuide.tsx`). A fresh install points to it once, on the
  stage. The walk-through for people who just want to use vizzy is
  [docs/erste-schritte.md](docs/erste-schritte.md).
- **Aktuell** — the first settings tab: what is new, newest first and by
  day, each entry with the controls it brought (live, the same controls as
  at their fixed place) and a link that opens that place. A dot on ⚙ and on
  the tab says there is something not looked at yet. The entries are data in
  `src/news/news.ts`; one whose controls no longer exist disappears by
  itself.
- **Workshops** — library (`L`), studio (`P`), Regie (`G`): full screen,
  closed with Esc or Schließen, never by a stray click beside them; the
  studio asks before dropping unsaved work.

Deleting anything (image, morph set, model, own preset, combo) happens at
once and offers "Rückgängig" for 8 seconds.

### Keys

The full list lives in `src/keys.ts`; the in-app help (`?`) and the
tooltips are generated from it.

`1`–`6` modes · `←`/`→` preset/scene · `F` fullscreen · `H` presentation
mode (toolbar and cursor stay away, keys keep working; persists) · `I` info
overlay (song, picture, tempo) · `U` live lyrics · `O` overlay mode · `E` settings · `C` cockpit · `G` Regie ·
`D` debug HUD · `?` help · `Esc` closes panels only, never fullscreen.
Milkdrop: `R` random · `A` auto-switch · `S` favourite · `L` library · `P`
studio · `T` tag bar · `B` layer B on/off · `Shift+B` layer B settings ·
`Q` / `Shift+Q` / `N` queue add / clear / next · `+`/`-` rate.
Keys that open a panel also leave presentation mode.

## Dev

Prerequisites (once): [Node.js](https://nodejs.org) 20+ and
[Rust](https://rustup.rs) (stable).

- **Windows**: stable-msvc plus an MSVC linker — any Visual Studio
  2017+ install with C++ tools works, otherwise grab the
  [Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)
  with the "Desktop development with C++" workload.
- **macOS**: Xcode Command Line Tools (`xcode-select --install`).

```
npm install
npm run app
```

Handy scripts:

| Script | What it does |
|---|---|
| `npm run app` | desktop app in dev mode (hot reload + audio capture) |
| `npm run dev` | frontend only, plain browser with animated demo data |
| `npm run typecheck` | TypeScript check without building |
| `npm run release` | release build for the host platform |
| `npm run release:mac` | universal macOS build (Intel + Apple Silicon) |
| `npm run setup:mac` | one-time: install both Rust targets for universal builds |

Tests have no npm script. Rust: `cargo test` in `src-tauri/` (unit tests in
the modules, plus `tests/comfy_mock.rs`, which drives the ComfyUI client
against a Python stand-in). Frontend: two plain Node checks without a test
framework, `node src/lyrics/syncCore.test.ts` and `node src/ui/undo.test.ts`
— they need a Node that runs TypeScript files directly (22.18+).

## Release build (share it!)

```
npm run release
```

Every build identifies itself under *Einstellungen → App → Über*:
`vizzy 0.1.0 · Build 37 · 97c3d7a · 06.11.2026, 21:41`. The build number is
the commit count, the hash gets `+dirty` when uncommitted changes went in,
and the dev server adds `· dev`. Vite bakes this in at build time, so commit
before `npm run release` if the line should name a clean commit. The version
lives in `package.json` **and** `src-tauri/tauri.conf.json`; the build
refuses to run if the two disagree.

### Windows

Produces two artifacts:

| Artifact | Path | Use |
|---|---|---|
| Portable exe | `src-tauri\target\release\vizzy.exe` | Runs directly; needs the WebView2 runtime (preinstalled on Win 10/11) |
| **Installer** | `src-tauri\target\release\bundle\nsis\vizzy_0.1.0_x64-setup.exe` | **The file to share** — installs WebView2 automatically if missing |

### macOS

The plain build targets the host architecture; for **one DMG that runs
on Intel and Apple Silicon** build universal:

```
npm run setup:mac
npm run release:mac
```

(`setup:mac` is a one-time `rustup target add` for both architectures.)

| Artifact | Path |
|---|---|
| App bundle | `src-tauri/target/universal-apple-darwin/release/bundle/macos/vizzy.app` |
| **DMG** | `src-tauri/target/universal-apple-darwin/release/bundle/dmg/vizzy_0.1.0_universal.dmg` |

macOS specifics (config in `src-tauri/tauri.macos.conf.json`):

- Needs **macOS 14.2+** (Core Audio process taps). Mic/line-in capture
  would work on older versions, but the bundle sets 14.2 as minimum.
- On first system-audio capture macOS asks for permission
  (System Settings → Privacy & Security → Screen & System Audio
  Recording → System Audio Recording Only). Mic capture prompts
  separately.
- The build is ad-hoc signed with the hardened runtime and the
  `audio-input` entitlement (`src-tauri/Entitlements.plist`) — without
  that entitlement macOS silently delivers zeros instead of audio.
  Gatekeeper will still warn on other Macs until the app is signed
  with a Developer ID and notarized: right-click → Open on first run.

Notes:

- The Windows build is unsigned, so SmartScreen will warn on first
  run: "More info" → "Run anyway". Code signing can be added later.
- The frontend (incl. Milkdrop presets and the Draco decoder) is
  embedded into the binary — no extra files needed next to the exe.
- Version and product name live in `src-tauri/tauri.conf.json`.

## Status

Version 0.1.0, Windows first. What the plans say against what is in the
code (as of 2026-12-03):

| Plan | Built | Open |
|---|---|---|
| [PLAN.md](PLAN.md) | Phases 0–4: capture of all three source kinds on Windows (WASAPI) and macOS (Core Audio process taps via `objc2-core-audio`, `src-tauri/src/audio/mac.rs`), classic modes, Milkdrop, thirteen 3D scenes; parameter editor and frequency listeners with a modulation matrix (route any Hz range onto any effect parameter, Settings → Audio) | Phase 5 (shader editor for custom visualizations), CI, code signing |
| [PLAN-milkdrop.md](PLAN-milkdrop.md) | M0–M6: trap fix, library and tags, drawer, layer B, studio, remix and breeding, local models and dev bridge, Milkdrop in 3D | vizzy variables in preset equations, Milkdrop as a material on scene geometry |
| [PLAN-playlists.md](PLAN-playlists.md) | Phases 1–7: now playing, Spotify login, pools and rules (Regie), queue, context ratings, choreographies, Lyrics Helper as a source | — |
| [PLAN-ux.md](PLAN-ux.md) | U0–U4 (its opening line still says otherwise) | — |
| [PLAN-stimme.md](PLAN-stimme.md) | S1–S3: singing voice as a modulation source, text events and reactions, synced lyrics with Whisper as the clock | S4–S6: 3D text scene, mood from an LLM, voice fingerprints |
| [PLAN-whisper.md](PLAN-whisper.md) | Steps 0–3 on Windows x64: build, download, start and supervision, settings, setup guide | uploading the program as the GitHub release the download expects (until then "Whisper einrichten" only works where the exe was put into the folder by hand), macOS |
| [PLAN-aufnahme.md](PLAN-aufnahme.md) | vizzy's side: takes, upload by hand and automatic, upload without a Spotify id | in Lyrics Helper: taking a take over as lyrics (steps 5 and 6), assigning by hand (C4) |

Windows only so far: now playing from the media session
(`src-tauri/src/nowplaying.rs`) and the built-in Whisper. On macOS the
overlay is not see-through and capture is mono, so the voice features fall
back to the band level.

A review of the whole code base and what came of it is in
[docs/review-2026-11-18.md](docs/review-2026-11-18.md) (German); what it
taught, in [docs/learnings.md](docs/learnings.md).
