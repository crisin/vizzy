//! The built-in Whisper: vizzy's own `whisper-server` (whisper.cpp), so live
//! lyrics need no Docker and no terminal (PLAN-whisper.md).
//!
//! Program and model are not part of the installer. "Einrichten" in the
//! settings downloads them into `<app_local_data>/whisper/` (local, not
//! roaming: the model has 1.6 GB), checked against the SHA-256 listed here.
//! While the lyrics worker wants it ([`Local::want`]), a supervisor keeps the
//! server running on a free port of 127.0.0.1 and hands its address to the
//! worker ([`Local::url`]); a minute after the last wish it stops and frees
//! the VRAM. `lyrics.rs` keeps talking HTTP, as it does to any other server.
//!
//! A process of its own on purpose: when Whisper crashes or hangs, the
//! picture keeps running, and vizzy's build needs no cmake and no GPU SDK.
//! The builds come from `tools/whisper-server/build-win.ps1`.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

const DIR: &str = "whisper";
const LOG: &str = "server.log";
/// the worker asks every step (at most every 5 s, `Tuning::sane`); this long
/// without a wish means "not wanted"
const WISH_TTL: Duration = Duration::from_secs(12);
/// a server that stayed up this long counts as working: its earlier deaths
/// are forgotten. Not at "ready" — a server that dies on its first request
/// would otherwise reload the model forever
const STABLE_AFTER: Duration = Duration::from_secs(60);
/// the server writes about a kilobyte per request; an evening is tens of MB
const LOG_MAX: u64 = 4 << 20;
/// how long the server stays after the last wish (switching lyrics off and
/// on again should not reload the model)
const IDLE_STOP: Duration = Duration::from_secs(60);
/// the model loads from disk and compiles its shaders on the first start
const START_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_RESTARTS: u32 = 3;

/// A file we download: where from, and what it must be.
struct Artifact {
    file: &'static str,
    url: &'static str,
    size: u64,
    sha256: &'static str,
}

/// whisper.cpp v1.9.5 with Vulkan, statically linked — runs on NVIDIA, AMD
/// and Intel without further packages, and on the CPU with `--no-gpu`.
#[cfg(all(target_os = "windows", target_arch = "x86_64"))]
const PROGRAM: Option<Artifact> = Some(Artifact {
    file: "whisper-server.exe",
    url: "https://github.com/crisin/vizzy/releases/download/whisper-server-1.9.5/whisper-server-1.9.5-vulkan-win-x64.exe",
    size: 48_133_632,
    sha256: "b280fd3b9867190f31c88b9aba2c580b491ec15df657370dc793aecaeda8cabe",
});
/// No build yet (macOS: Metal, step 4 of the plan) — the settings say so and
/// the own server stays available.
#[cfg(not(all(target_os = "windows", target_arch = "x86_64")))]
const PROGRAM: Option<Artifact> = None;

struct Model {
    id: &'static str,
    label: &'static str,
    does: &'static str,
    artifact: Artifact,
}

/// ggml models from huggingface.co/ggerganov/whisper.cpp, at a fixed
/// revision. The first one is the default.
const MODELS: &[Model] = &[
    Model {
        id: "standard",
        label: "Standard",
        does: "large-v3-turbo — am genauesten, braucht etwa 2 GB Grafikspeicher",
        artifact: Artifact {
            file: "ggml-large-v3-turbo.bin",
            url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo.bin",
            size: 1_624_555_275,
            sha256: "1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69",
        },
    },
    Model {
        id: "sparsam",
        label: "Sparsam",
        does: "dasselbe Modell komprimiert — braucht etwa 1 GB Grafikspeicher, hört etwas ungenauer",
        artifact: Artifact {
            file: "ggml-large-v3-turbo-q5_0.bin",
            url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q5_0.bin",
            size: 574_041_195,
            sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
        },
    },
];

fn model(id: &str) -> &'static Model {
    MODELS.iter().find(|m| m.id == id).unwrap_or(&MODELS[0])
}

/// The model's file name for a config value — for the take's `engine` note.
pub fn model_file(id: &str) -> &'static str {
    model(id).artifact.file
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
enum State {
    /// no build for this platform
    Unsupported,
    /// program or model not downloaded yet
    Missing,
    /// everything is there, nobody wants it right now
    Stopped,
    /// the process runs and loads the model
    Starting,
    Running,
    /// gave up after several starts; `message` says why
    Failed,
}

#[derive(Serialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
struct Download {
    /// "Programm" or the model's label
    what: String,
    done_bytes: u64,
    total_bytes: u64,
}

#[derive(Serialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
struct ModelStatus {
    id: &'static str,
    label: &'static str,
    does: &'static str,
    size: u64,
    installed: bool,
}

/// What the settings show — the `whisper-local` event and `whisper_local_status`.
#[derive(Serialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    state: State,
    /// why it failed (state `failed`)
    message: Option<String>,
    /// what computes: "Vulkan · NVIDIA GeForce RTX 5070" or "Prozessor"
    backend: Option<String>,
    /// id of the model that is loaded or loading
    model: Option<&'static str>,
    download: Option<Download>,
    /// the last download ended with this
    download_error: Option<String>,
    program_installed: bool,
    program_size: u64,
    models: Vec<ModelStatus>,
}

struct Running {
    child: Child,
    port: u16,
    model: &'static str,
    since: Instant,
    ready: bool,
    ready_at: Option<Instant>,
    no_gpu: bool,
}

struct Inner {
    run: Option<Running>,
    /// (model id, when) — the worker's last wish
    wish: Option<(&'static str, Instant)>,
    /// starts that ended badly in a row
    restarts: u32,
    next_try: Instant,
    /// starts in a row that died before the server ever answered
    early_deaths: u32,
    /// two such starts with the GPU: stay on the CPU until something changes
    /// (a stop, a retry, a new setup)
    no_gpu: bool,
    failed: Option<String>,
    backend: Option<String>,
    download: Option<Download>,
    download_error: Option<String>,
    sent: Option<Status>,
}

pub struct Local {
    dir: Mutex<Option<PathBuf>>,
    inner: Mutex<Inner>,
    cancel: AtomicBool,
}

pub type Shared = Arc<Local>;

pub fn new() -> Shared {
    Arc::new(Local {
        dir: Mutex::new(None),
        inner: Mutex::new(Inner {
            run: None,
            wish: None,
            restarts: 0,
            next_try: Instant::now(),
            early_deaths: 0,
            no_gpu: false,
            failed: None,
            backend: None,
            download: None,
            download_error: None,
            sent: None,
        }),
        cancel: AtomicBool::new(false),
    })
}

fn log(app: &tauri::AppHandle, line: String) {
    eprintln!("[vizzy-whisper] {line}");
    if let Some(b) = app.try_state::<crate::bridge::Bridge>() {
        crate::bridge::push_log(&b, format!("[whisper] {line}"));
    }
}

/// There, and as long as it should be (the hash is checked once, after the
/// download — not on every start of a 1.6 GB file).
fn installed(dir: &Path, a: &Artifact) -> bool {
    std::fs::metadata(dir.join(a.file)).is_ok_and(|m| m.is_file() && m.len() == a.size)
}

/// What the server said about its backend, for the status line.
fn backend_from_log(text: &str, no_gpu: bool) -> String {
    if no_gpu {
        return "Prozessor".into();
    }
    // "ggml_vulkan: 0 = NVIDIA GeForce RTX 5070 (NVIDIA) | uma: 0 | fp16: 1 | …"
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("ggml_vulkan: 0 = ") {
            let name = rest.split(" | ").next().unwrap_or(rest);
            let name = name.rsplit_once(" (").map_or(name, |(n, _)| n).trim();
            return format!("Vulkan · {name}");
        }
    }
    if text.contains("using Vulkan") {
        "Vulkan".into()
    } else if text.contains("using Metal") {
        "Metal".into()
    } else {
        "Prozessor".into()
    }
}

/// The last thing the server wrote — the reason it gave up, usually.
fn last_log_line(dir: &Path) -> String {
    let text = std::fs::read(dir.join(LOG)).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
    let line = text.lines().rev().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    line.chars().take(200).collect()
}

fn free_port() -> Option<u16> {
    std::net::TcpListener::bind(("127.0.0.1", 0)).ok()?.local_addr().ok().map(|a| a.port())
}

/// The child dies with us, however we die: a job object that kills its
/// processes when the last handle closes — and ours closes when vizzy ends.
#[cfg(windows)]
fn tie_to_us(child: &Child) {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    unsafe {
        let Ok(job) = CreateJobObjectW(None, None) else { return };
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let _ = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const core::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        let _ = AssignProcessToJobObject(job, HANDLE(child.as_raw_handle()));
        // never closed: the handle lives as long as vizzy does
    }
}

#[cfg(not(windows))]
fn tie_to_us(_child: &Child) {}

impl Inner {
    /// A clean slate: whatever went wrong before gets another chance, with
    /// the GPU.
    fn forgive(&mut self) {
        self.failed = None;
        self.restarts = 0;
        self.early_deaths = 0;
        self.no_gpu = false;
        self.next_try = Instant::now();
    }

    fn stop(&mut self) -> bool {
        let Some(mut r) = self.run.take() else { return false };
        let _ = r.child.kill();
        let _ = r.child.wait();
        true
    }
}

impl Local {
    fn dir(&self) -> Option<PathBuf> {
        self.dir.lock().unwrap().clone()
    }

    /// The lyrics worker wants the server with this model (`lyrics.json`'s
    /// `localModel`). Called every step while lyrics are on.
    pub fn want(&self, model_id: &str) {
        let mut g = self.inner.lock().unwrap();
        let fresh = g.wish.is_none_or(|(_, at)| at.elapsed() > WISH_TTL);
        // switched off and on again: a new chance after a failure
        if fresh && g.failed.is_some() {
            g.forgive();
        }
        g.wish = Some((model(model_id).id, Instant::now()));
    }

    /// Where the server answers, once the model is loaded.
    pub fn url(&self) -> Option<String> {
        let g = self.inner.lock().unwrap();
        g.run.as_ref().filter(|r| r.ready).map(|r| format!("http://127.0.0.1:{}", r.port))
    }

    /// vizzy ends: so does the server (on Windows the job object would do it
    /// too; this is the polite way and the only one elsewhere).
    pub fn shutdown(&self) {
        self.inner.lock().unwrap().stop();
    }

    fn status(&self, g: &Inner) -> Status {
        let dir = self.dir();
        let has = |a: &Artifact| dir.as_deref().is_some_and(|d| installed(d, a));
        let program_installed = PROGRAM.as_ref().is_some_and(has);
        let models: Vec<ModelStatus> = MODELS
            .iter()
            .map(|m| ModelStatus { id: m.id, label: m.label, does: m.does, size: m.artifact.size, installed: has(&m.artifact) })
            .collect();
        let state = if PROGRAM.is_none() {
            State::Unsupported
        } else if let Some(r) = &g.run {
            if r.ready { State::Running } else { State::Starting }
        } else if g.failed.is_some() {
            State::Failed
        } else if program_installed && models.iter().any(|m| m.installed) {
            State::Stopped
        } else {
            State::Missing
        };
        Status {
            state,
            message: g.failed.clone(),
            backend: g.run.as_ref().filter(|r| r.ready).and(g.backend.clone()),
            model: g.run.as_ref().map(|r| r.model),
            download: g.download.clone(),
            download_error: g.download_error.clone(),
            program_installed,
            program_size: PROGRAM.as_ref().map_or(0, |p| p.size),
            models,
        }
    }

    /// Tells the frontend, when something changed.
    fn publish(&self, app: &tauri::AppHandle) {
        let mut g = self.inner.lock().unwrap();
        let st = self.status(&g);
        if g.sent.as_ref() != Some(&st) {
            g.sent = Some(st.clone());
            // still under the lock: the supervisor and a download both
            // publish, and an older status must not arrive last
            let _ = app.emit("whisper-local", st);
        }
    }

    fn spawn_server(&self, dir: &Path, m: &'static Model, no_gpu: bool) -> Result<Running, String> {
        let program = PROGRAM.as_ref().ok_or("kein Programm für diese Plattform")?;
        let port = free_port().ok_or("kein freier Port")?;
        // emptied, then opened for appending: `step` can cut it later and
        // the server keeps writing at the new end
        std::fs::File::create(dir.join(LOG)).map_err(|e| format!("{LOG}: {e}"))?;
        let out = std::fs::OpenOptions::new().append(true).open(dir.join(LOG)).map_err(|e| format!("{LOG}: {e}"))?;
        let err = out.try_clone().map_err(|e| e.to_string())?;
        let threads = std::thread::available_parallelism().map_or(4, |n| n.get() / 2).clamp(2, 8);
        let mut cmd = Command::new(dir.join(program.file));
        cmd.current_dir(dir)
            .args(["--host", "127.0.0.1", "--port", &port.to_string(), "--threads", &threads.to_string(), "--flash-attn", "-m"])
            .arg(dir.join(m.artifact.file))
            .stdin(Stdio::null())
            .stdout(out)
            .stderr(err);
        if no_gpu {
            cmd.arg("--no-gpu");
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let child = cmd.spawn().map_err(|e| format!("Whisper lässt sich nicht starten: {e}"))?;
        tie_to_us(&child);
        Ok(Running { child, port, model: m.id, since: Instant::now(), ready: false, ready_at: None, no_gpu })
    }

    /// One round of the supervisor: is the server what the worker wants?
    async fn step(&self, app: &tauri::AppHandle, http: &reqwest::Client) {
        let Some(dir) = self.dir() else { return };
        let mut probe: Option<u16> = None;
        {
            let mut g = self.inner.lock().unwrap();
            let wish = g.wish.filter(|(_, at)| at.elapsed() <= WISH_TTL).map(|(id, _)| id);
            let idle = g.wish.is_none_or(|(_, at)| at.elapsed() > IDLE_STOP);

            // did it die?
            let died = match &mut g.run {
                Some(r) => r.child.try_wait().ok().flatten().map(|code| (code, r.ready, r.no_gpu)),
                None => None,
            };
            if let Some((code, was_ready, was_no_gpu)) = died {
                g.run = None;
                g.restarts += 1;
                let why = last_log_line(&dir);
                log(app, format!("server ended ({code}), start {} of {MAX_RESTARTS}: {why}", g.restarts));
                if was_ready {
                    g.early_deaths = 0;
                } else {
                    // it never got as far as answering. Once can be anything
                    // (the port was taken in the meantime); twice with the
                    // GPU: try without
                    g.early_deaths += 1;
                    if g.early_deaths >= 2 && !was_no_gpu {
                        g.no_gpu = true;
                    }
                }
                if g.restarts >= MAX_RESTARTS {
                    g.failed = Some(if why.is_empty() { format!("Whisper beendet sich sofort wieder ({code})") } else { why });
                }
                g.next_try = Instant::now() + Duration::from_secs(2 * g.restarts as u64);
            }

            // the wrong model, or nobody wants it any more
            let stop = match (&g.run, wish) {
                // another model — but only once it is downloaded: picking one
                // to see what it costs must not end the lyrics
                (Some(r), Some(id)) => r.model != id && installed(&dir, &model(id).artifact),
                (Some(_), None) => idle,
                _ => false,
            };
            if stop && g.stop() {
                g.forgive();
                log(app, "server stopped".into());
            }

            // up for a while: it works, earlier deaths no longer count
            if g.run.as_ref().is_some_and(|r| r.ready_at.is_some_and(|t| t.elapsed() > STABLE_AFTER)) {
                g.restarts = 0;
                g.early_deaths = 0;
            }
            if g.run.as_ref().is_some_and(|r| r.ready) && std::fs::metadata(dir.join(LOG)).is_ok_and(|m| m.len() > LOG_MAX) {
                if let Ok(f) = std::fs::OpenOptions::new().write(true).open(dir.join(LOG)) {
                    let _ = f.set_len(0);
                }
            }

            if let (None, Some(id), None) = (&g.run, wish, &g.failed) {
                let m = model(id);
                let ready_to_go = PROGRAM.as_ref().is_some_and(|p| installed(&dir, p)) && installed(&dir, &m.artifact);
                if ready_to_go && Instant::now() >= g.next_try {
                    let no_gpu = g.no_gpu;
                    match self.spawn_server(&dir, m, no_gpu) {
                        Ok(r) => {
                            log(app, format!("starting {} on port {}{}", m.artifact.file, r.port, if no_gpu { " (no GPU)" } else { "" }));
                            g.run = Some(r);
                        }
                        Err(e) => {
                            log(app, e.clone());
                            g.failed = Some(e);
                        }
                    }
                }
            }

            if let Some(r) = &mut g.run {
                if !r.ready {
                    if r.since.elapsed() > START_TIMEOUT {
                        let _ = r.child.kill();
                        let _ = r.child.wait();
                        g.run = None;
                        g.failed = Some("Whisper antwortet nicht — das Modell lädt länger als drei Minuten".into());
                    } else {
                        probe = Some(r.port);
                    }
                }
            }
        }

        if let Some(port) = probe {
            let ok = http
                .get(format!("http://127.0.0.1:{port}/"))
                .timeout(Duration::from_millis(800))
                .send()
                .await
                .is_ok_and(|r| r.status().is_success());
            if ok {
                let text = std::fs::read(dir.join(LOG)).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
                let mut g = self.inner.lock().unwrap();
                if let Some(r) = g.run.as_mut().filter(|r| r.port == port) {
                    r.ready = true;
                    r.ready_at = Some(Instant::now());
                    let (took, no_gpu) = (r.since.elapsed(), r.no_gpu);
                    let backend = backend_from_log(&text, no_gpu);
                    log(app, format!("ready after {:.1} s, {backend}", took.as_secs_f32()));
                    g.backend = Some(backend);
                }
            }
        }
        self.publish(app);
    }
}

/// Waits for `fut`, unless "Abbrechen" comes first — also while a stalled
/// connection would keep us waiting for its timeout.
async fn or_cancel<T>(cancel: &AtomicBool, fut: impl std::future::Future<Output = T>) -> Result<T, String> {
    tokio::pin!(fut);
    loop {
        tokio::select! {
            v = &mut fut => return Ok(v),
            _ = tokio::time::sleep(Duration::from_millis(200)) => {
                if cancel.load(Ordering::Relaxed) {
                    return Err("abgebrochen".into());
                }
            }
        }
    }
}

/// Downloads `a` into `dir`, resuming a `.part` file, and checks its hash.
/// `progress` hears how many bytes are there, a few times a second.
async fn fetch(http: &reqwest::Client, dir: &Path, a: &Artifact, cancel: &AtomicBool, mut progress: impl FnMut(u64)) -> Result<(), String> {
    let dest = dir.join(a.file);
    let part = dir.join(format!("{}.part", a.file));
    let io = |e: std::io::Error| format!("{}: {e}", part.display());

    // what a broken-off download left: hash it, then go on from there
    let (mut hasher, mut have) = {
        let part = part.clone();
        let limit = a.size;
        tokio::task::spawn_blocking(move || {
            let mut h = Sha256::new();
            let mut n = 0u64;
            if let Ok(mut f) = std::fs::File::open(&part) {
                if f.metadata().is_ok_and(|m| m.len() <= limit) {
                    let mut buf = vec![0u8; 1 << 20];
                    while let Ok(k) = f.read(&mut buf) {
                        if k == 0 {
                            break;
                        }
                        h.update(&buf[..k]);
                        n += k as u64;
                    }
                }
            }
            (h, n)
        })
        .await
        .map_err(|e| e.to_string())?
    };

    progress(have);

    if have < a.size {
        let mut req = http.get(a.url);
        if have > 0 {
            req = req.header(reqwest::header::RANGE, format!("bytes={have}-"));
        }
        let mut res = or_cancel(cancel, req.send()).await?.map_err(|e| format!("Download nicht möglich: {e}"))?;
        let status = res.status();
        if !status.is_success() {
            return Err(format!("Download nicht möglich: der Server antwortet {status}"));
        }
        if have > 0 && status != reqwest::StatusCode::PARTIAL_CONTENT {
            // the server ignored the range: from the start
            hasher = Sha256::new();
            have = 0;
        }
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(have > 0)
            .truncate(have == 0)
            .open(&part)
            .map_err(io)?;
        let mut told = Instant::now();
        loop {
            if cancel.load(Ordering::Relaxed) {
                return Err("abgebrochen".into());
            }
            let chunk = or_cancel(cancel, res.chunk()).await?.map_err(|e| format!("Download unterbrochen: {e}"))?;
            let Some(chunk) = chunk else { break };
            file.write_all(&chunk).map_err(io)?;
            hasher.update(&chunk);
            have += chunk.len() as u64;
            if told.elapsed() > Duration::from_millis(250) {
                told = Instant::now();
                progress(have);
            }
        }
        file.flush().map_err(io)?;
        progress(have);
    }

    if have != a.size {
        return Err(format!("Download unvollständig ({have} von {} Bytes)", a.size));
    }
    let hex: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if hex != a.sha256 {
        let _ = std::fs::remove_file(&part);
        return Err(format!("{} ist beschädigt angekommen (Prüfsumme stimmt nicht) — bitte noch einmal versuchen", a.file));
    }
    std::fs::rename(&part, &dest).map_err(io)
}

/// Finds the folder and starts the supervisor.
pub fn spawn(app: tauri::AppHandle, me: Shared) {
    if let Ok(base) = app.path().app_local_data_dir() {
        let dir = base.join(DIR);
        let _ = std::fs::create_dir_all(&dir);
        *me.dir.lock().unwrap() = Some(dir);
    }
    tauri::async_runtime::spawn(async move {
        let http = reqwest::Client::new();
        loop {
            me.step(&app, &http).await;
            tokio::time::sleep(Duration::from_millis(400)).await;
        }
    });
}

#[tauri::command]
pub fn whisper_local_status(me: tauri::State<'_, Shared>) -> Status {
    let g = me.inner.lock().unwrap();
    me.status(&g)
}

/// "Whisper einrichten": downloads the program (if missing) and the model.
/// Returns at once; progress comes with the `whisper-local` event.
#[tauri::command]
pub fn whisper_local_setup(model_id: String, app: tauri::AppHandle, me: tauri::State<'_, Shared>) -> Result<(), String> {
    let program = PROGRAM.as_ref().ok_or("Für dieses System gibt es das eingebaute Whisper noch nicht")?;
    let dir = me.dir().ok_or("kein Datenordner")?;
    let m = model(&model_id);
    {
        let mut g = me.inner.lock().unwrap();
        if g.download.is_some() {
            return Err("Ein Download läuft schon".into());
        }
        g.download = Some(Download { what: "Programm".into(), done_bytes: 0, total_bytes: program.size });
        g.download_error = None;
    }
    me.cancel.store(false, Ordering::Relaxed);
    let me = me.inner().clone();
    tauri::async_runtime::spawn(async move {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .read_timeout(Duration::from_secs(60))
            .build()
            .expect("http client");
        let mut result = Ok(());
        for (a, what) in [(program, "Programm"), (&m.artifact, m.label)] {
            if installed(&dir, a) {
                continue;
            }
            log(&app, format!("downloading {}", a.file));
            result = fetch(&http, &dir, a, &me.cancel, |done| {
                me.inner.lock().unwrap().download = Some(Download { what: what.into(), done_bytes: done, total_bytes: a.size });
                me.publish(&app);
            })
            .await;
            if result.is_err() {
                break;
            }
        }
        let mut g = me.inner.lock().unwrap();
        g.download = None;
        match result {
            Ok(()) => {
                // a fresh start for whatever failed before
                g.forgive();
            }
            Err(e) => {
                log(&app, e.clone());
                if e != "abgebrochen" {
                    g.download_error = Some(e);
                }
            }
        }
        drop(g);
        me.publish(&app);
    });
    Ok(())
}

/// Stops a running download; what arrived stays and the next try goes on
/// from there.
#[tauri::command]
pub fn whisper_local_cancel(me: tauri::State<'_, Shared>) {
    me.cancel.store(true, Ordering::Relaxed);
}

/// Deletes a model (the settings wait out the undo first). The program
/// stays — it is small and the other model needs it too.
#[tauri::command]
pub fn whisper_local_remove(model_id: String, app: tauri::AppHandle, me: tauri::State<'_, Shared>) -> Result<(), String> {
    let dir = me.dir().ok_or("kein Datenordner")?;
    let m = model(&model_id);
    // under the lock until the files are gone: the supervisor must not
    // start the server on this model again in between
    let mut g = me.inner.lock().unwrap();
    if g.run.as_ref().is_some_and(|r| r.model == m.id) {
        g.stop();
    }
    for f in [m.artifact.file.to_string(), format!("{}.part", m.artifact.file)] {
        match std::fs::remove_file(dir.join(&f)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("{f} lässt sich nicht löschen: {e}")),
        }
    }
    drop(g);
    me.publish(&app);
    Ok(())
}

/// "Noch einmal versuchen": after "failed", or when the server fell back
/// to the CPU — from the start, with the GPU.
#[tauri::command]
pub fn whisper_local_retry(me: tauri::State<'_, Shared>) {
    let mut g = me.inner.lock().unwrap();
    g.stop();
    g.forgive();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_backend_from_the_servers_log() {
        let log = "whisper_init_with_params_no_state: use gpu    = 1\n\
                   ggml_vulkan: Found 1 Vulkan devices:\n\
                   ggml_vulkan: 0 = NVIDIA GeForce RTX 5070 (NVIDIA) | uma: 0 | fp16: 1 | bf16: 0 | warp size: 32\n\
                   whisper_backend_init_gpu: using Vulkan0 backend\n";
        assert_eq!(backend_from_log(log, false), "Vulkan · NVIDIA GeForce RTX 5070");
        assert_eq!(backend_from_log(log, true), "Prozessor");
        assert_eq!(backend_from_log("whisper_backend_init_gpu: no GPU found\n", false), "Prozessor");
    }

    #[test]
    fn an_unknown_model_id_means_the_default() {
        assert_eq!(model("nope").id, "standard");
        assert_eq!(model_file("sparsam"), "ggml-large-v3-turbo-q5_0.bin");
    }

    /// HTTP stand-in for one request: serves `body`, honouring `Range`, and
    /// hands back the request it got.
    fn serve_once(body: &'static [u8]) -> (String, std::thread::JoinHandle<String>) {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = format!("http://{}/file", l.local_addr().unwrap());
        let h = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut buf = [0u8; 4096];
            let n = s.read(&mut buf).unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let from = req
                .lines()
                .find_map(|l| l.to_lowercase().strip_prefix("range: bytes=").map(|r| r.trim_end_matches('-').trim().parse::<usize>().unwrap()));
            let (status, part) = match from {
                Some(n) => ("206 Partial Content", &body[n..]),
                None => ("200 OK", body),
            };
            write!(s, "HTTP/1.1 {status}
Content-Length: {}
Connection: close

", part.len()).unwrap();
            s.write_all(part).unwrap();
            req
        });
        (addr, h)
    }

    fn sha(bytes: &[u8]) -> &'static str {
        let hex: String = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
        Box::leak(hex.into_boxed_str())
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vizzy-whisper-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    const BODY: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";

    #[tokio::test]
    async fn downloads_checks_and_renames() {
        let dir = temp("fresh");
        let (url, h) = serve_once(BODY);
        let a = Artifact { file: "m.bin", url: Box::leak(url.into_boxed_str()), size: BODY.len() as u64, sha256: sha(BODY) };
        let mut last = 0;
        fetch(&reqwest::Client::new(), &dir, &a, &AtomicBool::new(false), |n| last = n).await.unwrap();
        assert_eq!(std::fs::read(dir.join("m.bin")).unwrap(), BODY);
        assert!(!dir.join("m.bin.part").exists());
        assert_eq!(last, BODY.len() as u64);
        assert!(!h.join().unwrap().to_lowercase().contains("range:"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn goes_on_where_a_broken_download_stopped() {
        let dir = temp("resume");
        std::fs::write(dir.join("m.bin.part"), &BODY[..10]).unwrap();
        let (url, h) = serve_once(BODY);
        let a = Artifact { file: "m.bin", url: Box::leak(url.into_boxed_str()), size: BODY.len() as u64, sha256: sha(BODY) };
        fetch(&reqwest::Client::new(), &dir, &a, &AtomicBool::new(false), |_| {}).await.unwrap();
        assert_eq!(std::fs::read(dir.join("m.bin")).unwrap(), BODY);
        assert!(h.join().unwrap().to_lowercase().contains("range: bytes=10-"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_wrong_hash_leaves_nothing_behind() {
        let dir = temp("hash");
        let (url, _h) = serve_once(BODY);
        let a = Artifact { file: "m.bin", url: Box::leak(url.into_boxed_str()), size: BODY.len() as u64, sha256: sha(b"something else") };
        let err = fetch(&reqwest::Client::new(), &dir, &a, &AtomicBool::new(false), |_| {}).await.unwrap_err();
        assert!(err.contains("Prüfsumme"), "{err}");
        assert!(!dir.join("m.bin").exists() && !dir.join("m.bin.part").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_cancelled_download_keeps_its_part() {
        let dir = temp("cancel");
        let (url, _h) = serve_once(BODY);
        let a = Artifact { file: "m.bin", url: Box::leak(url.into_boxed_str()), size: BODY.len() as u64, sha256: sha(BODY) };
        let err = fetch(&reqwest::Client::new(), &dir, &a, &AtomicBool::new(true), |_| {}).await.unwrap_err();
        assert_eq!(err, "abgebrochen");
        assert!(!dir.join("m.bin").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn installed_means_there_and_complete() {
        let dir = std::env::temp_dir().join(format!("vizzy-whisper-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let a = Artifact { file: "x.bin", url: "", size: 4, sha256: "" };
        assert!(!installed(&dir, &a));
        std::fs::write(dir.join("x.bin"), b"abc").unwrap();
        assert!(!installed(&dir, &a), "a short file is not installed");
        std::fs::write(dir.join("x.bin"), b"abcd").unwrap();
        assert!(installed(&dir, &a));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
