# Learnings

Short, dated notes on what surprised us. Newest first.

## 2026-12-03 — macOS output selection

- **The Core Audio tap picks the signal.** Selecting an output as the
  aggregate device's clock still let a global tap capture other outputs.
  A tone playing through the MacBook speakers came through with BlackHole
  selected. Use an output-stream tap for an explicitly selected device.
- **Rust targets belong to a toolchain.** `rustup target add` can succeed
  while the Tauri CLI still launches Homebrew's Rust and fails to find the
  Intel standard library. Put rustup's bin directory first for a universal
  build.
- **A missing proc-macro crate can be a loader error.** On macOS 27 the
  release build reported `E0463`, but loading the dylib directly revealed
  an unaligned link-edit string pool. Keeping build dependencies unstripped
  avoids the older Rust toolchain bug ([rust-lang/rust#157750](https://github.com/rust-lang/rust/issues/157750)).

## 2026-11-18 — Review of the whole code base

- **End-to-end tests only cover the loop they drive.** The tempo tests fed
  the analyzer sample by sample and published after each; the Windows
  capture loop published once per packet and reset the hop counter. With
  480-frame packets that is a frame every 960 samples (98 instead of 184 in
  two seconds) while everything downstream counts time in hops of 512. The
  loop now calls the same `feed` the test does, and a test runs six packet
  sizes. Not measured: what packets the real devices deliver.
- **A name filter is not a secret store.** `store::resolve` kept paths
  inside the data directory, but `spotify.json` lives there too — and
  `./x.json` or a trailing dot went through the check. Names are now
  validated per segment, and the token files are refused by name.
- **"Reset on success" hides crash loops.** The restart counter went back to
  zero the moment the server answered, so one that died on its first real
  request reloaded 1.6 GB forever. Success is "stayed up for a minute".
- **A fallback needs a way back.** One failed start put Whisper on the CPU
  for the rest of the session, with no button. Fall back on the second
  failure, forgive on every stop, and offer the retry next to the warning.
- **An effect that re-attaches forgets.** The reactions kept "I switched
  layer B on for the refrain" in a closure, and the effect that attached
  them depended on `randomPreset`, which is new whenever the rotation
  changes. One star mid-refrain and layer B stayed on. Something with memory
  attaches once and reaches the current functions through a ref.
- **"Is one running? Then skip" loses the caller that needed the result.**
  The takes list skipped a refresh while one was under way, and "song is
  over" then looked for a file the running read had not seen. Hand out the
  running promise and read once more after it.
- **Async results ask what is true now, not what was true at the start.**
  A bred child, a depth map and a morph set all arrived seconds or minutes
  later and took over the picture regardless of what had been chosen since.
- **A lost WebGL context throws nothing.** Draw calls turn into no-ops and
  the picture stays black, so a `try`/`catch` around `render` never sees
  it. Ask `gl.isContextLost()` each frame (Butterchurn keeps its context on
  an internal canvas as `viz.gl`), throw the visualizer away and build a new
  one. `WEBGL_lose_context` lets you try that from devtools: `__md.gl`.
- **"Failed" as a boolean is a decision for the whole evening.** `bcFailed`
  and `viz3dFailed` were set once and never cleared. A retry with growing
  pauses costs nothing and survives a GPU that is gone for ten seconds.
- **A loopback stream on the old default device does not fail, it goes
  quiet.** Plugging in headphones leaves the speakers in place, silent.
  WASAPI only errors when the device disappears. Compare the default
  device's id once a second while following the default.
- **Undoing a mode is not a chain of `?`.** Leaving the overlay stopped at
  the first failed window call — and the first call was the one that makes
  the window clickable again. Try every step, return only the error that
  matters, and keep the saved state when that one fails so a second
  keypress can try again.
- **A thread that panics takes its mutex with it.** `catch_unwind` around
  the capture loop keeps the thread, but a lock held at that moment stays
  poisoned and every reader's `unwrap` panics from then on. For plain data
  (`Vec<f32>`), take the guard out of the `PoisonError`.
- **A remove that returns its undo.** `removeRule(id): () => void` — the
  store knows what it took out and where it sat, so it is the one to put it
  back; the UI only says "gelöscht" and hands the closure to `undoOffers`.
  The closure checks that the thing is still gone and merges with what
  changed since, instead of restoring a snapshot over newer edits.
- **A copied key label is wrong sooner or later.** Moving fifteen labels to
  `keys.ts` turned up one that already was: "Taste Shift+B" under the
  layer B switch, which is toggled with B.
- **An undo stack needs a deadline per entry, not one timer.** Restarting
  the timer on every deletion would keep the first offer on screen past its
  own eight seconds — and a Whisper model is really removed after 8.5 s,
  so its "Rückgängig" would bring back nothing. Each entry expires on its
  own; the stack takes `now` as an argument, which is what makes it
  testable in plain Node (`src/ui/undo.test.ts`).
- **Time as `f32` runs out after a day.** 24 bits: 7.8 ms per step after
  18 hours, more than a hop after 36. Widening every time variable to
  `f64` touches the whole grid code; letting the clock start over every
  ten minutes and moving the four kept points in time with it
  (`Phrasing::rebase`) touches four lines and is easy to prove equal.
- **`RandomState` is not a random number generator.** The bridge token was
  the clock hashed with a per-process seed. Secrets come from `getrandom`.
- **Read what you need to decide, decide, then read the rest.** The bridge
  read up to 8 MB of body before looking at the token. Split out as
  `read_request` over any `BufRead`, the order is testable with a `Cursor`
  — no socket and no app needed.
- **A cache with a TTL still grows if nothing sweeps it.** The Lyrics
  Helper cache checked the age on read and never removed an entry; a key
  that is not asked for again stays for good. Sweep on insert.
- **A content-hashed cache key needs a collector.** Preview pictures are
  keyed by preset content, so every edit left the old picture behind.
  Deleting "what no current key asks for" is only safe once every preset
  resolved — while the pack is still loading, everything looks unwanted.
- **Recorded audio is 115 MB an hour.** The lyrics log held 157 MB after
  five evenings. It has a budget now (2 GB, oldest first), and the switch
  that turns recording on says so.
- **Measure before tuning a render loop.** The review listed per-frame
  allocations and string-built parameter lookups as a speed problem. One
  frame of script costs 0.35–1.0 ms of a 16.7 ms budget, a slider move with
  a full re-render 0.4 ms. Nothing was changed. (Wrap
  `requestAnimationFrame` and time the callback; it works even where the
  frame rate itself is throttled.)
- **A CSP for Butterchurn needs `unsafe-eval`.** Presets are code and run
  through `new Function`. What the policy still buys: no foreign scripts,
  pictures or connections. Tauri applies it to the built app only; to try
  it earlier, build the frontend with the policy as a `<meta>` tag and open
  it in a browser (`built` in `.claude/launch.json`).
- **A list that needs names should not load files.** `getAll()` on a store
  whose records carry their bytes reads all of them. `getAllKeys()` plus a
  small self-repairing cache of what the list shows does the same job
  without a schema change in the main database.
- **An independent read finds what the author cannot.** All of the above in
  the new code came from a reviewer that only got the diff, not the
  reasoning. The list of what is still open: `docs/review-2026-11-18.md`.

## 2026-11-18 — Whisper built in

- **Vulkan is as fast as CUDA here.** whisper.cpp v1.9.5 with Vulkan on the
  RTX 5070: 165–180 ms per request (median, two songs from the log), against
  ~200 ms with the CUDA Docker image measured earlier. One build for every
  GPU vendor is enough; no CUDA variant.
- **The quantised model saves memory, not time.** `large-v3-turbo-q5_0`
  took 213 ms (slower than the full model) and committed fewer lines on the
  same song; it needs ~0.8 GB of VRAM instead of ~1.8 GB. It is the choice
  for small cards, not for slow ones.
- **The CPU is no fallback for live lyrics.** `--no-gpu`: 18 s per request
  with turbo-q5, 1.2 s with `base` (and its text is poor). The settings say
  so instead of offering a CPU model.
- **Nobody upstream ships the build we need.** whisper.cpp's releases have
  CPU and CUDA 11.8/12.4 for Windows x64 — no Vulkan, no CUDA 13 (RTX 50xx),
  no server for macOS. Hence `tools/whisper-server/build-win.ps1`.
- **"Static" still wanted a DLL.** With OpenMP on, the exe imports
  `VCOMP140.DLL` (the VC++ redistributable), which a fresh Windows lacks.
  `-DGGML_OPENMP=OFF` leaves `vulkan-1.dll` as the only import beyond the
  system. `ldd` in Git Bash shows it.
- **A child process needs a job object to die with its parent.** Killing
  vizzy hard leaves a plain child running (and holding 2 GB of VRAM).
  `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` on a job whose handle we never close
  ends it whenever vizzy ends, crash included — checked with `taskkill /F`.
- **Keep the downloader free of the app handle.** `fetch` takes a progress
  closure, so resume (`Range`), hash check and cancel run as plain unit tests
  against a ten-line TCP stand-in.
- **A new default must not move people who set things up.** `lyrics.json`
  without the new `server` key means "own server"; only a missing file
  starts with the built-in one. With serde's container default the key would
  silently have become `builtin`.
- **Onboarding without a second UI.** The setup list is the cockpit's and
  the Lyrics tab's own components next to a done/open mark — the same shop
  window idea as the news tab.

## 2026-11-17 — "Aktuell": news with live controls

- **"One place per function" survives a second view if the control is one
  component.** The news tab does not copy switches; it renders the same
  component (`ParamControl`, `LyricsControl`, the drawer's `app` elements)
  and links to the fixed place. What had to change first: the switches were
  inline JSX inside their tabs and had to become addressable by name.
- **A changelog in the UI rots unless it checks itself.** Entries name
  controls by id; an id that resolves to nothing is dropped, an entry left
  with nothing disappears, and the dev console names the stale reference.
- **Mark "seen" on mount, show "new" from a snapshot.** React's strict mode
  runs effects twice in dev, so "mark seen when the tab closes" fires at
  once. Taking the unseen ids into state first keeps the badges for the
  visit while the dot on ⚙ goes immediately.
- **A bigger settings view does not need a second UI.** The drawer was
  already resizable; a container query on its own width turns the tabs into
  a left navigation and lets the body flow in CSS columns. Every panel that
  is wired into the drawer (source, routing, ComfyUI, layer B) comes along
  for free, and a third of the picture stays visible as the live preview.
- **A search field must not be a dialog's first focusable.** The drawer
  focuses its first control on opening; with the field there, the opening
  key (`E`) landed in it and every shortcut after it too. DOM order keeps
  the close button first, CSS `order` puts the field where it belongs.
- **"Only what changed" is a CSS filter once rows carry a `changed`
  class** (`:has()` hides sections without one); collapsed sections have to
  be forced open for it, through a context.
- **A link into a tab that is not mounted yet needs a hand-over.** The jump
  sets a pending section id; the section takes it when it mounts (or on the
  event, if it is already there), opens, scrolls and glows.

## 2026-11-16 — One debug switch for lyrics

- **A debug recording has to be openable without tools.** The log's audio
  was raw `.f32` (fine for the offline test, useless in a player). It is
  16-bit WAV now — the very samples Whisper gets, half the size. The header
  sizes are rewritten after every block, so the file is valid whenever the
  app stops; that needs a file opened for writing, not appending (append
  mode ignores seeks).
- **Two halves of a story belong in one file.** The worker knows what was
  heard, the webview what the synced lyrics did with it. The webview's notes
  (`lyrics_note`) go through the worker into the same JSONL, stamped when
  they were made, instead of a second log to line up by hand.

## 2026-11-16 — Takes: song times for heard lines

- **A line's song time is asked for a moment in the past.** The worker knows
  how long ago a line ended; the media position is an anchor (position, when,
  playing). While paused the position stands still from the anchor on, but a
  line sung before the pause still lies before it — treating "paused" as one
  fixed position puts the last line of every pause ~2 s late.
- **Tell the worker the position only when it jumps.** The media session's
  samples jitter by about a second; re-anchoring on each one moves that jitter
  into the line times. One anchor that keeps running, replaced when the new
  sample is more than 1.5 s off (seek, pause), is steadier.
- **Measure "how much of the song" in audio heard, not in the span of the
  lines.** Skipping to the end makes the span 100 %.
- **Write the file as you go.** A worker has no reliable "app quits" moment;
  rewriting a small JSON after each line (temp file, rename) needs none.
- **A strict receiver wants exactly its fields.** Lyrics Helper validates
  with `forbidNonWhitelisted`, so one extra key in the take (our own
  `uploaded` note) is a 400. Strip bookkeeping before sending, and pass the
  receiver's `message` on to the user instead of a bare status code.
- **"Done" is an event of its own.** The file appearing and the take being
  complete are different moments; uploading on the first would send a third
  of a song. The worker says `lyrics-take-done` when the song changes.

## 2026-11-14 — Chorus and synced lyrics

- **A chorus is just a line the song had before.** Word-LCS ≥ 0.7 against
  every earlier committed line (≥ 3 words, so "oh yeah" never counts) found
  both choruses of "Take On Me" end to end and left verse 2 alone.
- **Whisper as a clock:** a heard line located in the LRC text gives the
  offset to the media position. Take the median and only jump after two
  agreeing matches — a single chorus line matched to the wrong chorus is the
  usual error, so search near the expected time first.
- **Pure logic in its own file runs under plain Node 26** (type stripping):
  checks without adding a test framework; `tsconfig` excludes `*.test.ts`.

## 2026-11-14 — Overlay mode

- **A click-through window needs a way out that is not the window.** With
  `set_ignore_cursor_events(true)` vizzy never gets focus, so its own keys
  are dead; a global shortcut (`tauri-plugin-global-shortcut`, Rust side,
  no webview permission) is the exit. The mode is never persisted.
- **Transparency is a creation-time window property** (`transparent` in
  `tauri.conf.json`); normal mode stays opaque because the page paints its
  own background.
- **Do not test global shortcuts by injecting keys into the user's
  desktop** — whatever has focus gets them too (here: a running game).

## 2026-11-14 — Singing voice without a model

- **Pitch trackers don't find voices in a mix.** YIN periodicity on the
  vocal band of the full mix scored AUC ~0.5 (chance) on three of four
  songs against Demucs vocals: synths and guitars are just as periodic.
- **The stereo image does.** Per FFT bin, keep only what sits dead centre
  (side < 0.1 × mid): its share of the band is 0.7–0.8 while singing,
  0.25–0.4 otherwise. Its level alone matched the four-feature logistic
  fit. Pure relative loudness needs that absolute anchor — a constantly
  empty centre otherwise normalizes to "always singing".
- **Demucs on CPU in a throwaway `python:3.11-slim` container** is enough
  for 60 s calibration clips (a few minutes, no CUDA build, no VM OOM).
  Ground truth: vocals stem above −26 dBFS per 512-sample hop.
- Rap over a centred beat is the hard case (gate 65 %); speech streams are
  "voice" too, which is fine for effects.

## 2026-11-14 — Lyrics profiles and transcript log

- **Shorter isn't just faster, it's wronger.** Offline over five songs:
  step 300 ms / window 1.2–8 s is ~1.6 s behind (standard 2.4 s), but on
  sung German it invents lines in other languages ("Eyvuz dövdürmen zun")
  where the standard hears the right ones. More context helps less than
  expected: 700 ms / 2.5–15 s is 2.7 s behind and only slightly cleaner.
  Raising the agreement threshold (0.88) and the logprob floor made things
  worse — an invented outro line got through. Profiles in `store.ts`.
- **Record what Whisper heard, not the source.** The log's `.f32` per song
  replays through `lyrics_offline` with the same lines as live — a song
  that went wrong at a party can be tuned at the desk afterwards.
- **`serde_json::to_value` widens f32 to f64** (`0.7` → `0.699999988`).
  Go through `to_string` for logs people read.

## 2026-11-14 — Live lyrics with Whisper

- **Whisper on music works better than expected.** `large-v3-turbo` on the mixed
  signal (no vocal separation) gets German, English, Spanish and fast rap nearly word
  for word. ~200 ms per 5–12 s window on an RTX 5070.
- **whisper.cpp's `no_speech_prob` is useless on music.** It reported 7e-11 for a
  purely instrumental intro that it transcribed as "Музыка". What does work: drop a
  window whose whole answer is filler ("Thank you.", "Bye.", "you"), and when the
  window is full without agreement, drop the first segment unless the previous run
  heard it too. Invented text is rarely stable; sung text is.
- **Silero VAD drops sung lines.** At every threshold from 0.1 to 0.5 whole lines
  went missing (a rock vocal entirely). It stays opt-in in the container
  (`WHISPER_VAD=1`).
- **Whisper loops on repetitive vocals** ("I'm in, I'm in, …" for a whole window,
  3× slower). Cap repeated phrases of 1–4 words at four repetitions.
- **A settings tab can drive a Rust worker live without restarts.** The
  worker re-reads its config every step; the webview debounces saves to
  `lyrics.json` (300 ms) and shows back what Rust clamped. Lets you tune the
  agreement knobs while the song plays.
- **Do not build ggml-cuda inside Docker Desktop.** The CUDA template instances ran
  the Docker VM out of memory, even at `-j 6`; the OOM killer took other running
  containers with it. The project's own image `ghcr.io/ggml-org/whisper.cpp:main-cuda`
  ships CUDA 13.0 and runs on Blackwell (sm_120).
