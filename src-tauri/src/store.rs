//! Small JSON documents in the app data directory (`tags.json`, later the
//! preset files). Plain files rather than webview storage, so they can be
//! read, diffed, shared — and written by a tool outside the app.

use std::path::PathBuf;
use tauri::Manager;

/// Files in the data directory that are not the frontend's business: they
/// hold tokens (CLAUDE.md, rule 2). Their own modules read and write them.
const SECRETS: [&str; 3] = ["spotify.json", "newhelper.json", "bridge.json"];

/// A name the frontend may use: a bare file name or one sub folder, every
/// part a plain name (no `.`, no `..`, nothing Windows would quietly map to
/// another file by dropping a trailing dot or space), and none of the files
/// with tokens.
fn name_ok(name: &str) -> bool {
    let parts: Vec<&str> = name.split('/').collect();
    !name.is_empty()
        && name.len() < 200
        && !name.contains('\\')
        && !name.contains(':')
        && parts.len() <= 2
        && parts.iter().all(|p| {
            !p.is_empty() && !p.starts_with('.') && !p.ends_with('.') && !p.ends_with(' ') && !p.contains("..")
        })
        && !SECRETS.contains(&parts[parts.len() - 1].to_lowercase().as_str())
}

/// Only bare file names, optionally one level of sub folder (`presets/x.json`):
/// the frontend must never be able to reach outside the data directory.
fn resolve(app: &tauri::AppHandle, name: &str) -> Result<PathBuf, String> {
    if !name_ok(name) {
        return Err(format!("invalid data file name: {name}"));
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join(name))
}

/// `None` when the file does not exist yet.
#[tauri::command]
pub fn data_read(app: tauri::AppHandle, name: String) -> Result<Option<String>, String> {
    let path = resolve(&app, &name)?;
    match std::fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

/// Written to a temp file and renamed, so a crash mid-write never leaves a
/// half file behind.
#[tauri::command]
pub fn data_write(app: tauri::AppHandle, name: String, contents: String) -> Result<(), String> {
    let path = resolve(&app, &name)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, contents).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn data_dir(app: tauri::AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.display().to_string())
}

#[derive(serde::Serialize)]
pub struct DataEntry {
    /// path relative to the data directory, e.g. `presets/x.json`
    name: String,
    /// modification time, ms since the epoch — the frontend polls this to
    /// notice files written by something else (an editor, Claude Code)
    modified: u64,
}

/// JSON files in one sub folder of the data directory (empty when missing).
#[tauri::command]
pub fn data_list(app: tauri::AppHandle, dir: String) -> Result<Vec<DataEntry>, String> {
    let base = resolve(&app, &format!("{dir}/x"))?;
    let folder = base.parent().ok_or("no folder")?.to_path_buf();
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(&folder) else {
        return Ok(out);
    };
    for entry in rd.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let modified = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        if let Some(file) = path.file_name().and_then(|n| n.to_str()) {
            out.push(DataEntry { name: format!("{dir}/{file}"), modified });
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

#[tauri::command]
pub fn data_delete(app: tauri::AppHandle, name: String) -> Result<(), String> {
    let path = resolve(&app, &name)?;
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Opens a folder of the data directory in the system file manager. Done
/// here rather than through the opener plugin's JS API so no path scope has
/// to be granted to the webview.
#[tauri::command]
pub fn data_open_dir(app: tauri::AppHandle, dir: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let path = resolve(&app, &format!("{dir}/x"))?;
    let folder = path.parent().ok_or("no folder")?.to_path_buf();
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    app.opener()
        .open_path(folder.display().to_string(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::name_ok;

    #[test]
    fn plain_names_and_one_sub_folder_pass() {
        for n in ["tags.json", "presets/x.json", "lyrics-takes/2026-11-16 a-ha – Take On Me.json", "analysis/abc.json", "presets/x"] {
            assert!(name_ok(n), "{n}");
        }
    }

    #[test]
    fn nothing_leaves_the_data_directory() {
        for n in ["", "../x.json", "a/../x.json", "/etc/passwd", "C:/x.json", "a\\b.json", "a/b/c.json", "./x.json", "a//b.json", "..", "."] {
            assert!(!name_ok(n), "{n}");
        }
    }

    #[test]
    fn the_files_with_tokens_are_out_of_reach() {
        for n in ["spotify.json", "newhelper.json", "bridge.json", "Spotify.JSON", "spotify.json.", "spotify.json ", "./spotify.json", "x/spotify.json"] {
            assert!(!name_ok(n), "{n}");
        }
    }
}
