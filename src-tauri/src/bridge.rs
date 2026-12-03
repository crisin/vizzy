//! Dev bridge: a tiny HTTP server on 127.0.0.1 that lets a tool outside the
//! app — Claude Code, a script — drive the preset workflow: read what is
//! playing, load a preset, render a preview of a preset JSON and get back
//! an image plus any compile errors, read the log.
//!
//! Off unless switched on in Settings. Binds to loopback only, on a random
//! port, and every request must carry the token written next to the port in
//! `<app data>/bridge.json` — so another local process cannot drive the app
//! by guessing a port.
//!
//! Requests that need the webview (load, preview, screenshot) are forwarded
//! as a `bridge-command` event; the frontend answers with `bridge_reply`,
//! which wakes the waiting HTTP thread.

use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Emitter, Manager};

const LOG_LINES: usize = 300;
/// Largest request body: a preset JSON with its shaders is a few hundred kB.
const MAX_BODY: usize = 8 * 1024 * 1024;
/// Request line plus headers.
const MAX_HEAD: usize = 16 * 1024;

#[derive(Default)]
pub struct BridgeState {
    running: AtomicBool,
    /// counts the starts: a listener thread serves only the start it belongs
    /// to, so stop-then-start never leaves the old one accepting as well
    generation: AtomicU64,
    port: Mutex<u16>,
    token: Mutex<String>,
    next_id: AtomicU64,
    pending: Mutex<HashMap<u64, mpsc::Sender<String>>>,
    /// latest state pushed by the frontend (JSON text)
    state: Mutex<String>,
    log: Mutex<VecDeque<String>>,
}

pub type Bridge = Arc<BridgeState>;

pub fn new() -> Bridge {
    Arc::new(BridgeState::default())
}

/// Keeps the last lines of the frontend log for `GET /log`.
pub fn push_log(bridge: &Bridge, line: String) {
    let mut log = bridge.log.lock().unwrap();
    log.push_back(line);
    while log.len() > LOG_LINES {
        log.pop_front();
    }
}

/// 128 bits from the operating system, as hex. (It used to be the clock run
/// through `RandomState`, which is a hash seed, not a source of secrets.)
fn token() -> Result<String, String> {
    let mut buf = [0u8; 16];
    getrandom::fill(&mut buf).map_err(|e| format!("kein Zufall vom System: {e}"))?;
    Ok(buf.iter().map(|b| format!("{b:02x}")).collect())
}

/// Compares without stopping at the first difference, so the time it takes
/// says nothing about how much of a guessed token was right.
fn same_token(given: &str, real: &str) -> bool {
    let (a, b) = (given.as_bytes(), real.as_bytes());
    !real.is_empty() && a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[derive(serde::Serialize)]
pub struct BridgeInfo {
    port: u16,
    token: String,
    file: String,
}

#[tauri::command]
pub fn bridge_start(app: tauri::AppHandle, bridge: tauri::State<'_, Bridge>) -> Result<BridgeInfo, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let file = dir.join("bridge.json");
    if bridge.running.load(Ordering::SeqCst) {
        return Ok(BridgeInfo {
            port: *bridge.port.lock().unwrap(),
            token: bridge.token.lock().unwrap().clone(),
            file: file.display().to_string(),
        });
    }
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let tok = token()?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let info = serde_json::json!({
        "url": format!("http://127.0.0.1:{port}"),
        "port": port,
        "token": tok,
        "header": "X-Vizzy-Token",
        "docs": "docs/bridge.md in the vizzy repository",
    });
    std::fs::write(&file, serde_json::to_string_pretty(&info).unwrap()).map_err(|e| e.to_string())?;
    // "running" only now that nothing can fail any more: an error above used
    // to leave the bridge marked as running with nobody listening
    *bridge.port.lock().unwrap() = port;
    *bridge.token.lock().unwrap() = tok.clone();
    let mine = bridge.generation.fetch_add(1, Ordering::SeqCst) + 1;
    bridge.running.store(true, Ordering::SeqCst);
    eprintln!("[vizzy-bridge] listening on 127.0.0.1:{port}");

    let shared = bridge.inner().clone();
    let json = file.clone();
    std::thread::spawn(move || {
        listener.set_nonblocking(true).ok();
        let current = |s: &BridgeState| s.running.load(Ordering::SeqCst) && s.generation.load(Ordering::SeqCst) == mine;
        while current(&shared) {
            match listener.accept() {
                Ok((stream, _)) => {
                    let s = shared.clone();
                    let a = app.clone();
                    std::thread::spawn(move || {
                        if let Err(e) = handle(stream, &s, &a) {
                            eprintln!("[vizzy-bridge] {e}");
                        }
                    });
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(50));
                }
                Err(e) => {
                    eprintln!("[vizzy-bridge] accept failed: {e}");
                    break;
                }
            }
        }
        // ended by itself (accept failed), not by a stop or a newer start:
        // say so, or Settings would go on showing a bridge that is gone
        if current(&shared) {
            shared.running.store(false, Ordering::SeqCst);
            let _ = std::fs::remove_file(&json);
        }
        eprintln!("[vizzy-bridge] stopped");
    });
    Ok(BridgeInfo { port, token: tok, file: file.display().to_string() })
}

#[tauri::command]
pub fn bridge_stop(app: tauri::AppHandle, bridge: tauri::State<'_, Bridge>) -> Result<(), String> {
    bridge.running.store(false, Ordering::SeqCst);
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = std::fs::remove_file(dir.join("bridge.json"));
    }
    Ok(())
}

/// The frontend publishes what is on screen; `GET /state` returns it.
#[tauri::command]
pub fn bridge_set_state(json: String, bridge: tauri::State<'_, Bridge>) {
    *bridge.state.lock().unwrap() = json;
}

/// The frontend's answer to a forwarded command.
#[tauri::command]
pub fn bridge_reply(id: u64, json: String, bridge: tauri::State<'_, Bridge>) {
    if let Some(tx) = bridge.pending.lock().unwrap().remove(&id) {
        let _ = tx.send(json);
    }
}

fn respond(stream: &mut TcpStream, status: &str, body: &str) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(body.as_bytes())?;
    stream.flush()
}

/// What a client asked for, once it has shown the token.
struct Request {
    method: String,
    path: String,
    body: String,
}

/// Why a request was turned away: status line and JSON body.
type Refusal = (&'static str, &'static str);

/// Reads one request. The order matters: request line and headers (a few kB
/// at most), then the token, and only for the right token the body.
fn read_request<R: BufRead>(reader: &mut R, real_token: &str) -> Result<Request, Refusal> {
    const BAD: Refusal = ("400 Bad Request", r#"{"error":"not an HTTP request"}"#);
    // a head longer than this is not one of ours
    let mut head = Read::take(&mut *reader, MAX_HEAD as u64);
    let mut line = String::new();
    head.read_line(&mut line).map_err(|_| BAD)?;
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").split('?').next().unwrap_or("").to_string();
    let mut len = 0usize;
    let mut tok = String::new();
    loop {
        let mut h = String::new();
        let n = head.read_line(&mut h).map_err(|_| BAD)?;
        if n == 0 {
            // ended, or ran into the limit, before the empty line
            return Err(("431 Request Header Fields Too Large", r#"{"error":"request head too long or cut off"}"#));
        }
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            let k = k.trim().to_ascii_lowercase();
            if k == "content-length" {
                len = v.trim().parse().unwrap_or(0);
            } else if k == "x-vizzy-token" {
                tok = v.trim().to_string();
            }
        }
    }
    if !same_token(&tok, real_token) {
        return Err(("401 Unauthorized", r#"{"error":"missing or wrong X-Vizzy-Token (see bridge.json)"}"#));
    }
    if len > MAX_BODY {
        // not cut off and parsed as half a JSON
        return Err(("413 Payload Too Large", r#"{"error":"body larger than 8 MB"}"#));
    }
    let mut body = vec![0u8; len];
    reader.read_exact(&mut body).map_err(|_| BAD)?;
    Ok(Request { method, path, body: String::from_utf8_lossy(&body).to_string() })
}

fn handle(stream: TcpStream, bridge: &BridgeState, app: &tauri::AppHandle) -> Result<(), String> {
    stream.set_nonblocking(false).ok();
    stream.set_read_timeout(Some(Duration::from_secs(10))).ok();
    let mut reader = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);
    let mut out = stream;
    let real = bridge.token.lock().unwrap().clone();
    let Request { method, path, body } = match read_request(&mut reader, &real) {
        Ok(r) => r,
        Err((status, json)) => return respond(&mut out, status, json).map_err(|e| e.to_string()),
    };

    let reply = match (method.as_str(), path.as_str()) {
        ("GET", "/state") => {
            let s = bridge.state.lock().unwrap().clone();
            Ok(if s.is_empty() { "{}".to_string() } else { s })
        }
        ("GET", "/log") => {
            let log: Vec<String> = bridge.log.lock().unwrap().iter().cloned().collect();
            Ok(serde_json::to_string(&log).unwrap())
        }
        ("POST", "/load") | ("POST", "/preview") | ("POST", "/screenshot") | ("POST", "/save") => {
            forward(bridge, app, &path[1..], &body)
        }
        _ => Err(("404 Not Found", r#"{"error":"unknown endpoint — see docs/bridge.md"}"#.to_string())),
    };
    match reply {
        Ok(json) => respond(&mut out, "200 OK", &json),
        Err((status, json)) => respond(&mut out, status, &json),
    }
    .map_err(|e| e.to_string())
}

/// Hands a request to the webview and waits for its answer.
fn forward(bridge: &BridgeState, app: &tauri::AppHandle, kind: &str, body: &str) -> Result<String, (&'static str, String)> {
    let payload: serde_json::Value = if body.trim().is_empty() {
        serde_json::json!({})
    } else {
        serde_json::from_str(body).map_err(|e| ("400 Bad Request", format!(r#"{{"error":"body is not JSON: {e}"}}"#)))?
    };
    let id = bridge.next_id.fetch_add(1, Ordering::SeqCst) + 1;
    let (tx, rx) = mpsc::channel();
    bridge.pending.lock().unwrap().insert(id, tx);
    app.emit("bridge-command", serde_json::json!({ "id": id, "kind": kind, "body": payload }))
        .map_err(|e| ("500 Internal Server Error", format!(r#"{{"error":"{e}"}}"#)))?;
    match rx.recv_timeout(Duration::from_secs(30)) {
        Ok(json) => Ok(json),
        Err(_) => {
            bridge.pending.lock().unwrap().remove(&id);
            Err(("504 Gateway Timeout", r#"{"error":"the app did not answer in 30 s — is the window open?"}"#.to_string()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_token_is_128_bits_of_hex_and_new_every_time() {
        let (a, b) = (token().unwrap(), token().unwrap());
        assert_eq!(a.len(), 32);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    const TOKEN: &str = "00112233445566778899aabbccddeeff";

    fn ask(raw: &[u8]) -> Result<Request, Refusal> {
        read_request(&mut std::io::Cursor::new(raw.to_vec()), TOKEN)
    }

    #[test]
    fn a_request_with_the_token_is_read_whole() {
        let raw = format!("POST /preview?x=1 HTTP/1.1\r\nx-vizzy-token: {TOKEN}\r\nContent-Length: 7\r\n\r\n{{\"a\":1}}");
        let r = ask(raw.as_bytes()).ok().unwrap();
        assert_eq!((r.method.as_str(), r.path.as_str(), r.body.as_str()), ("POST", "/preview", "{\"a\":1}"));
    }

    #[test]
    fn without_the_token_the_body_is_never_read() {
        // announces 8 MB and sends none of it: a reader that wanted the body
        // first would fail on the missing bytes instead of saying 401
        let raw = "POST /load HTTP/1.1\r\nX-Vizzy-Token: wrong\r\nContent-Length: 8388608\r\n\r\n";
        assert_eq!(ask(raw.as_bytes()).err().unwrap().0, "401 Unauthorized");
        let raw = "GET /state HTTP/1.1\r\n\r\n";
        assert_eq!(ask(raw.as_bytes()).err().unwrap().0, "401 Unauthorized");
    }

    #[test]
    fn too_much_is_refused_not_cut_off() {
        let raw = format!("POST /load HTTP/1.1\r\nX-Vizzy-Token: {TOKEN}\r\nContent-Length: {}\r\n\r\n", MAX_BODY + 1);
        assert_eq!(ask(raw.as_bytes()).err().unwrap().0, "413 Payload Too Large");
        let raw = format!("GET /state HTTP/1.1\r\nX-Junk: {}\r\nX-Vizzy-Token: {TOKEN}\r\n\r\n", "a".repeat(MAX_HEAD));
        assert_eq!(ask(raw.as_bytes()).err().unwrap().0, "431 Request Header Fields Too Large");
    }

    #[test]
    fn only_the_whole_token_passes() {
        let real = "00112233445566778899aabbccddeeff";
        assert!(same_token(real, real));
        assert!(!same_token("", real));
        assert!(!same_token(&real[..31], real));
        assert!(!same_token("00112233445566778899aabbccddeefe", real));
        // a bridge that never started has no token, and nothing matches that
        assert!(!same_token("", ""));
    }
}
