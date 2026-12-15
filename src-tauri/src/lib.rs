use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

fn http_client_redirects() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent(concat!(
                    "ExileCompass/",
                    env!("CARGO_PKG_VERSION"),
                    " (https://github.com/juddisjudd/exilecompass)"
                ))
                .timeout(std::time::Duration::from_secs(60))
                .build()
                .map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

fn http_client_no_redirect() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent(concat!(
                    "ExileCompass/",
                    env!("CARGO_PKG_VERSION"),
                    " (https://github.com/juddisjudd/exilecompass)"
                ))
                .redirect(reqwest::redirect::Policy::none())
                .timeout(std::time::Duration::from_secs(30))
                .build()
                .map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

fn write_file_atomic(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("cache");
    let tmp = path.with_file_name(format!(".{name}.{}.{n}.tmp", std::process::id()));
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    if let Err(e) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    Ok(())
}

use overlay_core::{
    find_poe1_window, find_poe2_window, focus_window, is_window_alive, KeyChord, WindowInfo,
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

/// Native window titles and the crash-log folder. The user-facing name in the
/// title bar comes from tauri.conf.json's productName (overridable per run via
/// `bun run dev:app`); this constant stays the release name so a dev run never
/// writes logs to a different folder than the README documents.
const APP_NAME: &str = "ExileCompass";

mod account;
use account::{
    account_begin_link, account_poe_token, account_poll_link, account_status, account_unlink,
    addons_poe_leagues, addons_poe_stash_list, addons_poe_stash_tab,
};

pub mod audio;
pub mod voice;
use voice::{
    voice_is_listening, voice_list_input_devices, voice_list_phrases, voice_start_listening,
    voice_stop_listening, VoiceState,
};

mod tts_offline;
use tts_offline::{
    tts_offline_download, tts_offline_remove, tts_offline_speak, tts_offline_voices, TtsOfflineState,
};

mod tts;
use tts::{
    tts_delete_elevenlabs_key_keychain, tts_get_elevenlabs_key_keychain,
    tts_list_elevenlabs_voices, tts_list_output_devices, tts_play_audio, tts_speak_elevenlabs,
    tts_sapi_warm, tts_set_elevenlabs_key_keychain, tts_speak_sapi, tts_stop,
};

/// Resolve the game-specific window finder for a `game` id ("poe1" | "poe2").
/// Unrecognized ids fall back to PoE2 (the app's original/default game).
fn find_window_for_game(game: &str) -> Option<WindowInfo> {
    match game {
        "poe1" => find_poe1_window(),
        _ => find_poe2_window(),
    }
}

fn game_display_name(game: &str) -> &'static str {
    match game {
        "poe1" => "Path of Exile",
        _ => "Path of Exile 2",
    }
}

struct OverlayState {
    game_hwnd: Mutex<Option<isize>>,
    click_through: Mutex<bool>,
    /// Which game the overlay currently targets: "poe1" or "poe2".
    active_game: Mutex<String>,
}

impl OverlayState {
    fn new() -> Self {
        Self {
            game_hwnd: Mutex::new(None),
            click_through: Mutex::new(false),
            active_game: Mutex::new("poe2".to_string()),
        }
    }
}

// ── Persistent settings store (disk-backed) ──────────────────────────────────
//
// WebView2's localStorage is not reliably persisted across dev restarts, so
// config values that must survive restarts (e.g. the chosen log file path) are
// stored in a real JSON file under the OS app-config directory instead.
//
// The file is read once and kept in memory; every change rewrites it through a
// temp file + rename, so a crash mid-write leaves the previous copy intact
// instead of a truncated file that would load as empty and wipe every setting.


#[derive(Default)]
struct SettingsStore(Mutex<Option<Settings>>);

// Add-on storage has its own file: panels cache large payloads, and settings.json is rewritten every few seconds while playing.
struct Settings {
    app: HashMap<String, String>,
    addons: HashMap<String, String>,
}

#[derive(Clone, Copy)]
enum StoreFile {
    App,
    Addons,
}

/// Prefix `AddonsPanel.svelte` puts on every add-on storage key.
const ADDON_STORAGE_PREFIX: &str = "EXILECOMPASS_ADDON_";

impl StoreFile {
    fn for_key(key: &str) -> Self {
        if key.starts_with(ADDON_STORAGE_PREFIX) {
            StoreFile::Addons
        } else {
            StoreFile::App
        }
    }

    fn file_name(self) -> &'static str {
        match self {
            StoreFile::App => "settings.json",
            StoreFile::Addons => "addon-storage.json",
        }
    }
}

impl Settings {
    fn map(&mut self, file: StoreFile) -> &mut HashMap<String, String> {
        match file {
            StoreFile::App => &mut self.app,
            StoreFile::Addons => &mut self.addons,
        }
    }
}

fn store_path(app: &AppHandle, file: StoreFile) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(file.file_name()))
}

fn load_store_file(app: &AppHandle, file: StoreFile) -> HashMap<String, String> {
    store_path(app, file)
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_store_file(
    app: &AppHandle,
    file: StoreFile,
    map: &HashMap<String, String>,
) -> Result<(), String> {
    let path = store_path(app, file)?;
    let tmp = path.with_extension("json.tmp");
    let json = match file {
        StoreFile::App => serde_json::to_string_pretty(map),
        StoreFile::Addons => serde_json::to_string(map),
    }
    .map_err(|e| e.to_string())?;
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

fn save_settings_file(app: &AppHandle, map: &HashMap<String, String>) -> Result<(), String> {
    save_store_file(app, StoreFile::App, map)
}

/// Also moves the add-on keys that older versions kept in settings.json.
fn load_settings(app: &AppHandle) -> Settings {
    let mut settings = Settings {
        app: load_store_file(app, StoreFile::App),
        addons: load_store_file(app, StoreFile::Addons),
    };
    let legacy: Vec<String> = settings
        .app
        .keys()
        .filter(|k| k.starts_with(ADDON_STORAGE_PREFIX))
        .cloned()
        .collect();
    if legacy.is_empty() {
        return settings;
    }
    let mut moved = settings.addons.clone();
    for key in &legacy {
        if let Some(value) = settings.app.get(key) {
            moved.entry(key.clone()).or_insert_with(|| value.clone());
        }
    }
    // Write the add-on file first: a crash before the second write then leaves a duplicate, never a lost key.
    if save_store_file(app, StoreFile::Addons, &moved).is_ok() {
        settings.addons = moved;
        for key in &legacy {
            settings.app.remove(key);
        }
        let _ = save_store_file(app, StoreFile::App, &settings.app);
    }
    settings
}

fn with_store<R>(app: &AppHandle, f: impl FnOnce(&mut Settings) -> R) -> R {
    let store = app.state::<SettingsStore>();
    let mut guard = store.0.lock().unwrap_or_else(|e| e.into_inner());
    f(guard.get_or_insert_with(|| load_settings(app)))
}

/// Run `f` on the in-memory settings map, loading it from disk on first use.
/// The lock is held across any save `f` does, so the file on disk always
/// matches the order changes were made in.
fn with_settings<R>(app: &AppHandle, f: impl FnOnce(&mut HashMap<String, String>) -> R) -> R {
    with_store(app, |s| f(&mut s.app))
}

fn read_setting(app: &AppHandle, key: &str) -> Option<String> {
    with_store(app, |s| {
        let primary = match StoreFile::for_key(key) {
            StoreFile::App => &s.app,
            StoreFile::Addons => &s.addons,
        };
        // A failed migration leaves add-on keys in settings.json, so fall back to it.
        primary.get(key).or_else(|| s.app.get(key)).cloned()
    })
}

/// Whether the in-app updater can self-update this install. Tauri's Linux
/// updater only supports AppImage (it replaces the running AppImage file in
/// place, located via the `APPIMAGE` env var). `.deb` / AUR / other system
/// installs must update through their package manager, so we surface manual
/// update guidance for those instead of an Install button that would fail.
#[tauri::command]
fn update_supported() -> bool {
    #[cfg(target_os = "linux")]
    {
        std::env::var_os("APPIMAGE").is_some()
    }
    #[cfg(not(target_os = "linux"))]
    {
        true
    }
}

// The store commands stay sync on purpose: they then run in call order on the
// main thread, so two un-awaited sets of the same key can't land reversed.
#[tauri::command]
fn store_get(app: AppHandle, key: String) -> Option<String> {
    read_setting(&app, &key)
}

#[tauri::command]
fn store_set(app: AppHandle, key: String, value: String) -> Result<(), String> {
    let file = StoreFile::for_key(&key);
    with_store(&app, |s| {
        let map = s.map(file);
        if map.get(&key) == Some(&value) {
            return Ok(());
        }
        let prev = map.insert(key.clone(), value);
        if let Err(e) = save_store_file(&app, file, map) {
            match prev {
                Some(old) => {
                    map.insert(key, old);
                }
                None => {
                    map.remove(&key);
                }
            }
            return Err(e);
        }
        Ok(())
    })
}

#[tauri::command]
fn store_remove(app: AppHandle, key: String) -> Result<(), String> {
    let file = StoreFile::for_key(&key);
    with_store(&app, |s| {
        if matches!(file, StoreFile::Addons) {
            if let Some(old_app) = s.app.remove(&key) {
                if let Err(e) = save_store_file(&app, StoreFile::App, &s.app) {
                    s.app.insert(key, old_app);
                    return Err(e);
                }
            }
        }
        let map = s.map(file);
        let Some(prev) = map.remove(&key) else {
            return Ok(());
        };
        if let Err(e) = save_store_file(&app, file, map) {
            map.insert(key, prev);
            return Err(e);
        }
        Ok(())
    })
}

const ADDONS_STATE_KEY: &str = "EXILECOMPASS_ADDONS_STATE_V1";

/// Fixed release-asset filename the addon build pipeline uploads, so installs
/// can construct the download URL without querying the GitHub API.
const ADDON_PACKAGE_ASSET: &str = "exilecompass-addon.zip";

#[derive(serde::Serialize, serde::Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AddonRecord {
    id: String,
    name: String,
    version: String,
    enabled: bool,
    trust: String,
    source: String,
    permissions: Vec<String>,
    has_update: bool,
    update_version: Option<String>,
    last_error: Option<String>,
    /// Whether the addon contributes a panel (has `entry.panel`).
    #[serde(default)]
    has_panel: bool,
    /// When pinned, the host promotes the panel to a top-level tab.
    #[serde(default)]
    pinned: bool,
    /// Short label for the panel tab (from `contributions.view.panels[].title`).
    #[serde(default)]
    panel_title: Option<String>,
    /// Which games the add-on supports ("poe1"/"poe2"); empty means the
    /// manifest predates the field and the hub falls back to registry data.
    #[serde(default)]
    games: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    install_dir: Option<String>,
}

#[derive(serde::Deserialize)]
struct AddonManifestEntry {
    main: Option<String>,
    panel: Option<String>,
    data: Option<String>,
}

#[derive(serde::Deserialize)]
struct AddonManifest {
    id: String,
    name: String,
    version: String,
    homepage: Option<String>,
    #[serde(alias = "repoUrl")]
    repo_url: Option<String>,
    entry: Option<AddonManifestEntry>,
    permissions: Option<Vec<String>>,
    games: Option<Vec<String>>,
    contributions: Option<serde_json::Value>,
}

/// Keeps only recognized game ids, lowercased, so a typo in a manifest can't
/// invent a third game in the hub UI.
fn normalize_games(games: Option<Vec<String>>) -> Vec<String> {
    games
        .unwrap_or_default()
        .into_iter()
        .map(|g| g.trim().to_lowercase())
        .filter(|g| g == "poe1" || g == "poe2")
        .collect()
}

/// Pull the first declared panel's `title` and `pinDefault` out of a manifest's
/// `contributions.view.panels`, if any.
fn manifest_panel_meta(manifest: &AddonManifest) -> (Option<String>, bool) {
    let panel = manifest
        .contributions
        .as_ref()
        .and_then(|c| c.get("view"))
        .and_then(|v| v.get("panels"))
        .and_then(|p| p.as_array())
        .and_then(|a| a.first());
    let title = panel
        .and_then(|p| p.get("title"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let pin_default = panel
        .and_then(|p| p.get("pinDefault"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    (title, pin_default)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct RegistryAddon {
    id: String,
    name: String,
    author: String,
    repo_url: String,
    description: String,
    latest_version: String,
    trust: String,
    compatible: bool,
    games: Vec<String>,
}

fn read_addons(app: &AppHandle) -> Vec<AddonRecord> {
    read_setting(app, ADDONS_STATE_KEY)
        .and_then(|s| serde_json::from_str::<Vec<AddonRecord>>(&s).ok())
        .unwrap_or_default()
}

fn update_addons<R>(
    app: &AppHandle,
    f: impl FnOnce(&mut Vec<AddonRecord>) -> Result<R, String>,
) -> Result<R, String> {
    with_settings(app, |map| {
        let mut addons: Vec<AddonRecord> = map
            .get(ADDONS_STATE_KEY)
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_default();
        let out = f(&mut addons)?;
        let json = serde_json::to_string(&addons).map_err(|e| e.to_string())?;
        let prev = map.insert(ADDONS_STATE_KEY.to_string(), json);
        if let Err(e) = save_settings_file(app, map) {
            match prev {
                Some(old) => {
                    map.insert(ADDONS_STATE_KEY.to_string(), old);
                }
                None => {
                    map.remove(ADDONS_STATE_KEY);
                }
            }
            return Err(e);
        }
        Ok(out)
    })
}

fn registry_url_candidates() -> Vec<String> {
    let mut out = Vec::new();

    if let Ok(explicit) = std::env::var("EXILECOMPASS_REGISTRY_URL") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            out.push(trimmed.to_string());
        }
    }

    out.push("https://registry.exilecompass.com/registry.v1.json".to_string());
    out
}

fn is_url(value: &str) -> bool {
    value.starts_with("https://") || value.starts_with("http://")
}

async fn fetch_registry_from_url(url: &str) -> Result<String, String> {
    let client = http_client_redirects()?;
    let response = client
        .get(url)
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("Registry request failed ({status}) for {url}"));
    }
    response.text().await.map_err(|e| e.to_string())
}

fn parse_registry_addons(raw: &str) -> Result<Vec<RegistryAddon>, String> {
    let json: serde_json::Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;

    // Supported shape A:
    // { "addons": [{ id, name, description, latestVersion, trust, compatible }] }
    if let Some(items) = json.get("addons").and_then(|v| v.as_array()) {
        let mapped = items
            .iter()
            .filter_map(|item| {
                Some(RegistryAddon {
                    id: item.get("id")?.as_str()?.to_string(),
                    name: item
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Unnamed addon")
                        .to_string(),
                    author: item
                        .get("author")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Unknown author")
                        .to_string(),
                    repo_url: item
                        .get("repoUrl")
                        .or_else(|| item.get("repo_url"))
                        .or_else(|| item.get("homepage"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                    description: item
                        .get("description")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                    latest_version: item
                        .get("latestVersion")
                        .or_else(|| item.get("latest_version"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("0.0.0")
                        .to_string(),
                    trust: item
                        .get("trust")
                        .and_then(|v| v.as_str())
                        .unwrap_or("unverified")
                        .to_string(),
                    compatible: item
                        .get("compatible")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(true),
                    games: normalize_games(
                        item.get("games")
                            .and_then(|v| v.as_array())
                            .map(|a| {
                                a.iter()
                                    .filter_map(|g| g.as_str().map(|s| s.to_string()))
                                    .collect()
                            }),
                    ),
                })
            })
            .collect();
        return Ok(mapped);
    }

    // Supported shape B (registry spec draft):
    // { "packages": [{ id, latest, versions: [{ version }] }] }
    if let Some(packages) = json.get("packages").and_then(|v| v.as_array()) {
        let mapped = packages
            .iter()
            .filter_map(|pkg| {
                let id = pkg.get("id")?.as_str()?.to_string();
                let latest = pkg
                    .get("latest")
                    .and_then(|v| v.as_str())
                    .or_else(|| {
                        pkg.get("versions")
                            .and_then(|v| v.as_array())
                            .and_then(|arr| arr.first())
                            .and_then(|v| v.get("version"))
                            .and_then(|v| v.as_str())
                    })
                    .unwrap_or("0.0.0")
                    .to_string();

                Some(RegistryAddon {
                    name: id.clone(),
                    id,
                    author: "Unknown author".to_string(),
                    repo_url: "".to_string(),
                    description: "From registry package index".to_string(),
                    latest_version: latest,
                    trust: "verified".to_string(),
                    compatible: true,
                    games: Vec::new(),
                })
            })
            .collect();
        return Ok(mapped);
    }

    Err("Unsupported registry format".to_string())
}

fn resolve_manifest_entry_path(
    addon_root: &std::path::Path,
    value: &str,
    field_name: &str,
) -> Result<std::path::PathBuf, String> {
    if !value.starts_with("./") {
        return Err(format!("{field_name} must start with './'"));
    }
    let candidate = addon_root.join(&value[2..]);
    if !candidate.exists() {
        return Err(format!("{field_name} points to a missing file: {value}"));
    }
    Ok(candidate)
}

/// Validate a *built* addon package as it sits on disk after install: the
/// manifest plus a `dist/` directory of bundled, browser-runnable JS. Authors
/// write TypeScript; the release pipeline bundles it to `./dist/*.js`, so we
/// never validate or run `src/` here.
fn validate_addon_layout(
    manifest_path: &std::path::Path,
    manifest: &AddonManifest,
) -> Result<(), String> {
    let manifest_name = manifest_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    if manifest_name != "plugin.manifest.json" {
        return Err("Manifest filename must be plugin.manifest.json".to_string());
    }

    let addon_root = manifest_path
        .parent()
        .ok_or("Manifest path must include a parent directory")?;

    if !addon_root.join("README.md").is_file() {
        return Err("Package must include README.md".to_string());
    }
    if !addon_root.join("dist").is_dir() {
        return Err("Package must include a built dist directory".to_string());
    }

    let entry = manifest
        .entry
        .as_ref()
        .ok_or("Manifest must include an entry object")?;

    // A package must expose at least one runnable bundle (panel and/or main).
    let runnable = [entry.main.as_deref(), entry.panel.as_deref()];
    if runnable.iter().all(|v| v.is_none()) {
        return Err("Manifest entry must declare a panel or main bundle".to_string());
    }

    for (field, value) in [("entry.main", entry.main.as_deref()), ("entry.panel", entry.panel.as_deref())] {
        let Some(value) = value else { continue };
        if !value.starts_with("./dist/") {
            return Err(format!("{field} must be a bundled file inside ./dist/"));
        }
        if !(value.ends_with(".js") || value.ends_with(".mjs")) {
            return Err(format!("{field} must target a bundled .js/.mjs file"));
        }
        let _ = resolve_manifest_entry_path(addon_root, value, field)?;
    }

    if let Some(data) = entry.data.as_deref() {
        if !data.starts_with("./data/") {
            return Err("entry.data must be inside ./data/".to_string());
        }
        let _ = resolve_manifest_entry_path(addon_root, data, "entry.data")?;
    }

    Ok(())
}

#[tauri::command]
fn addons_list(app: AppHandle) -> Vec<AddonRecord> {
    read_addons(&app)
}

#[tauri::command]
fn addons_set_enabled(app: AppHandle, id: String, enabled: bool) -> Result<(), String> {
    update_addons(&app, |addons| {
        if let Some(addon) = addons.iter_mut().find(|a| a.id == id) {
            addon.enabled = enabled;
            return Ok(());
        }
        Err("Addon not found".to_string())
    })
}

#[tauri::command]
fn addons_set_pinned(app: AppHandle, id: String, pinned: bool) -> Result<(), String> {
    update_addons(&app, |addons| {
        if let Some(addon) = addons.iter_mut().find(|a| a.id == id) {
            addon.pinned = pinned;
            return Ok(());
        }
        Err("Addon not found".to_string())
    })
}

#[tauri::command]
fn addons_uninstall(app: AppHandle, id: String) -> Result<(), String> {
    let removed = update_addons(&app, |addons| {
        let Some(pos) = addons.iter().position(|a| a.id == id) else {
            return Err("Addon not found".to_string());
        };
        Ok(addons.remove(pos))
    })?;
    if removed.source == "registry" {
        if let (Ok(root), Ok(safe)) = (addons_dir(&app), sanitize_id(&id)) {
            let dest = root.join(safe);
            if dest.parent() == Some(root.as_path()) && dest.exists() {
                let _ = std::fs::remove_dir_all(&dest);
            }
        }
    }
    Ok(())
}

#[tauri::command]
fn addons_install_from_manifest(
    app: AppHandle,
    path: String,
    source: Option<String>,
) -> Result<AddonRecord, String> {
    let manifest_path = std::path::PathBuf::from(&path);
    let source = source.unwrap_or_else(|| "manual".to_string());
    install_record_from_manifest(&app, &manifest_path, &source, None, None)
}

/// Validate the addon package rooted at `manifest_path`, build its record and
/// persist it. Shared by manual (local path) and registry (downloaded) installs.
/// `trust_override` lets the registry index dictate the trust level; otherwise
/// it's derived from the install source.
fn install_record_from_manifest(
    app: &AppHandle,
    manifest_path: &std::path::Path,
    source: &str,
    trust_override: Option<&str>,
    expected_id: Option<&str>,
) -> Result<AddonRecord, String> {
    let raw = std::fs::read_to_string(manifest_path).map_err(|e| e.to_string())?;
    let manifest: AddonManifest = serde_json::from_str(&raw).map_err(|e| e.to_string())?;

    if let Some(expected) = expected_id {
        if manifest.id != expected {
            return Err(format!(
                "Manifest id '{}' does not match registry id '{expected}'",
                manifest.id
            ));
        }
    }

    let has_repo_link = manifest
        .homepage
        .as_deref()
        .map(|v| !v.trim().is_empty())
        .unwrap_or(false)
        || manifest
            .repo_url
            .as_deref()
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false);
    if !has_repo_link {
        return Err("Addon manifest must include a repository/homepage link (homepage or repoUrl)".to_string());
    }

    validate_addon_layout(manifest_path, &manifest)?;

    let has_panel = manifest
        .entry
        .as_ref()
        .and_then(|e| e.panel.as_ref())
        .is_some();
    let (panel_title, pin_default) = manifest_panel_meta(&manifest);
    let install_dir = if source == "manual" {
        manifest_path.parent().map(|p| p.to_string_lossy().into_owned())
    } else {
        None
    };

    update_addons(app, |addons| {
        let existing = addons.iter().find(|a| a.id == manifest.id);
        let pinned = existing.map(|a| a.pinned).unwrap_or(pin_default);
        let enabled = existing.map(|a| a.enabled).unwrap_or(true);

        let record = AddonRecord {
            id: manifest.id,
            name: manifest.name,
            version: manifest.version,
            enabled,
            trust: trust_override
                .map(|t| t.to_string())
                .unwrap_or_else(|| if source == "registry" { "verified" } else { "unverified" }.to_string()),
            source: source.to_string(),
            permissions: manifest.permissions.unwrap_or_default(),
            has_update: false,
            update_version: None,
            last_error: None,
            has_panel,
            pinned,
            panel_title,
            games: normalize_games(manifest.games),
            install_dir,
        };

        if let Some(existing) = addons.iter_mut().find(|a| a.id == record.id) {
            *existing = record.clone();
        } else {
            addons.push(record.clone());
        }
        Ok(record)
    })
}

/// Where downloaded addon packages are extracted: `<app_data>/addons/<id>/`.
fn addons_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("addons");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Keep an addon id safe to use as a single directory name (no traversal,
/// no separators). Ids come from the remote registry, so never trust them:
/// reject anything that would resolve to the parent (`.`, `..`, all-dots) or
/// is empty after sanitizing.
fn sanitize_id(id: &str) -> Result<String, String> {
    let cleaned: String = id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' })
        .collect();
    if cleaned.is_empty() || cleaned.chars().all(|c| c == '.') {
        return Err(format!("Invalid addon id: {id}"));
    }
    Ok(cleaned)
}

/// Pull `(owner, repo)` out of a GitHub URL like
/// `https://github.com/owner/repo` (trailing `/` or `.git` tolerated).
fn parse_github_owner_repo(url: &str) -> Option<(String, String)> {
    let rest = url
        .strip_prefix("https://github.com/")
        .or_else(|| url.strip_prefix("http://github.com/"))?;
    let rest = rest.trim_end_matches('/');
    let mut parts = rest.split('/');
    let owner = parts.next()?.to_string();
    let repo = parts.next()?.trim_end_matches(".git").to_string();
    if owner.is_empty() || repo.is_empty() {
        return None;
    }
    Some((owner, repo))
}

const ADDON_ZIP_MAX_BYTES: usize = 25 * 1024 * 1024;
const ADDON_EXTRACTED_MAX_BYTES: u64 = 64 * 1024 * 1024;

async fn http_get_bytes(url: &str) -> Result<Vec<u8>, String> {
    let client = http_client_redirects()?;
    let response = client.get(url).send().await.map_err(|e| e.to_string())?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("HTTP {status} for {url}"));
    }
    read_body_capped(response, ADDON_ZIP_MAX_BYTES, "Addon archive too large").await
}

fn extract_zip(zip_bytes: &[u8], dest: &std::path::Path) -> Result<(), String> {
    use std::io::Read;
    let reader = std::io::Cursor::new(zip_bytes);
    let mut archive = zip::ZipArchive::new(reader).map_err(|e| e.to_string())?;
    let mut total_written: u64 = 0;
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(rel) = entry.enclosed_name() else {
            continue;
        };
        if rel.as_os_str().is_empty() {
            continue;
        }
        let out_path = dest.join(&rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&out_path).map_err(|e| e.to_string())?;
        } else {
            if let Some(parent) = out_path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let remaining = ADDON_EXTRACTED_MAX_BYTES.saturating_sub(total_written);
            let mut limited = entry.take(remaining + 1);
            let mut out = std::fs::File::create(&out_path).map_err(|e| e.to_string())?;
            let n = std::io::copy(&mut limited, &mut out).map_err(|e| e.to_string())?;
            total_written += n;
            if total_written > ADDON_EXTRACTED_MAX_BYTES {
                return Err("Extracted addon exceeds size limit".to_string());
            }
        }
    }
    Ok(())
}

#[tauri::command]
async fn addons_install_from_registry(app: AppHandle, id: String) -> Result<AddonRecord, String> {
    let entry = resolve_registry_addons(None)
        .await?
        .into_iter()
        .find(|a| a.id == id)
        .ok_or_else(|| format!("Addon {id} not found in registry"))?;

    if !entry.compatible {
        return Err(format!("Addon {id} is not compatible with this app version"));
    }

    let (owner, repo) = parse_github_owner_repo(&entry.repo_url)
        .ok_or_else(|| format!("Addon {id} has no installable GitHub repoUrl"))?;

    let ver = entry.latest_version.trim_start_matches('v');
    let tag_candidates = [format!("v{ver}"), ver.to_string()];

    let mut zip_bytes = None;
    let mut last_err = String::from("no release asset matched");
    for tag in &tag_candidates {
        let url = format!(
            "https://github.com/{owner}/{repo}/releases/download/{tag}/{ADDON_PACKAGE_ASSET}"
        );
        match http_get_bytes(&url).await {
            Ok(bytes) => {
                zip_bytes = Some(bytes);
                break;
            }
            Err(e) => last_err = e,
        }
    }
    let zip_bytes = zip_bytes.ok_or_else(|| {
        format!("Failed to download {ADDON_PACKAGE_ASSET} for {owner}/{repo}@{ver}: {last_err}")
    })?;

    let safe_id = sanitize_id(&id)?;
    let app_clone = app.clone();
    let id_clone = id.clone();
    let trust = entry.trust.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<AddonRecord, String> {
        static STAGE_SEQ: AtomicU64 = AtomicU64::new(0);
        let root = addons_dir(&app_clone)?;
        let dest = root.join(&safe_id);
        if dest.parent() != Some(root.as_path()) {
            return Err(format!("Refusing to install addon with unsafe id: {id_clone}"));
        }
        let seq = STAGE_SEQ.fetch_add(1, Ordering::Relaxed);
        let staging = root.join(format!(".staging-{safe_id}-{}-{seq}", std::process::id()));
        let backup = root.join(format!(".backup-{safe_id}-{}-{seq}", std::process::id()));
        std::fs::create_dir_all(&staging).map_err(|e| e.to_string())?;

        let stage_res = (|| -> Result<(), String> {
            extract_zip(&zip_bytes, &staging)?;
            let manifest_path = staging.join("plugin.manifest.json");
            if !manifest_path.is_file() {
                return Err("Downloaded package is missing plugin.manifest.json at its root".to_string());
            }
            let raw = std::fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?;
            let manifest: AddonManifest = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
            if manifest.id != id_clone {
                return Err(format!(
                    "Downloaded manifest id '{}' does not match registry id '{id_clone}'",
                    manifest.id
                ));
            }
            validate_addon_layout(&manifest_path, &manifest)?;
            Ok(())
        })();
        if let Err(e) = stage_res {
            let _ = std::fs::remove_dir_all(&staging);
            return Err(e);
        }

        let had_dest = dest.exists();
        if had_dest {
            if let Err(e) = std::fs::rename(&dest, &backup) {
                let _ = std::fs::remove_dir_all(&staging);
                return Err(e.to_string());
            }
        }
        if let Err(e) = std::fs::rename(&staging, &dest) {
            let _ = std::fs::remove_dir_all(&staging);
            if had_dest {
                let _ = std::fs::rename(&backup, &dest);
            }
            return Err(e.to_string());
        }

        let manifest_path = dest.join("plugin.manifest.json");
        match install_record_from_manifest(&app_clone, &manifest_path, "registry", Some(&trust), Some(&id_clone)) {
            Ok(record) => {
                if had_dest {
                    let _ = std::fs::remove_dir_all(&backup);
                }
                Ok(record)
            }
            Err(e) => {
                let _ = std::fs::remove_dir_all(&dest);
                if had_dest {
                    let _ = std::fs::rename(&backup, &dest);
                }
                Err(e)
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AddonPanelPayload {
    /// The addon's bundled panel JS (a single ESM module exporting `mount`).
    code: String,
    title: String,
}

/// Read an installed addon's bundled panel module so the host can run it inside
/// a sandboxed iframe. Resolves `entry.panel` from the on-disk manifest, keeps
/// the path inside the addon directory, and returns the JS text.
#[tauri::command]
fn addons_read_panel(app: AppHandle, id: String) -> Result<AddonPanelPayload, String> {
    let custom_dir = read_addons(&app)
        .into_iter()
        .find(|a| a.id == id)
        .and_then(|a| a.install_dir)
        .map(std::path::PathBuf::from);
    let addon_root = match custom_dir {
        Some(dir) => dir,
        None => addons_dir(&app)?.join(sanitize_id(&id)?),
    };
    let manifest_path = addon_root.join("plugin.manifest.json");
    let raw = std::fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?;
    let manifest: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;

    let panel_rel = manifest
        .get("entry")
        .and_then(|e| e.get("panel"))
        .and_then(|v| v.as_str())
        .ok_or("This add-on does not provide a panel")?;
    if !panel_rel.starts_with("./") {
        return Err("entry.panel must be a relative './' path".to_string());
    }
    let panel_path = addon_root.join(&panel_rel[2..]);

    // Resolve symlinks/.. and confirm the file is still inside the addon dir.
    let canon_root = addon_root.canonicalize().map_err(|e| e.to_string())?;
    let canon_panel = panel_path.canonicalize().map_err(|e| e.to_string())?;
    if !canon_panel.starts_with(&canon_root) {
        return Err("entry.panel escapes the addon directory".to_string());
    }

    let code = std::fs::read_to_string(&canon_panel).map_err(|e| e.to_string())?;

    let title = manifest
        .get("contributions")
        .and_then(|c| c.get("view"))
        .and_then(|v| v.get("panels"))
        .and_then(|p| p.as_array())
        .and_then(|a| a.first())
        .and_then(|p| p.get("title"))
        .and_then(|v| v.as_str())
        .or_else(|| manifest.get("name").and_then(|v| v.as_str()))
        .unwrap_or("Add-on")
        .to_string();

    Ok(AddonPanelPayload { code, title })
}

#[tauri::command]
async fn addons_load_registry(path: Option<String>) -> Result<Vec<RegistryAddon>, String> {
    resolve_registry_addons(path).await
}

async fn resolve_registry_addons(path: Option<String>) -> Result<Vec<RegistryAddon>, String> {
    if let Some(p) = path {
        if is_url(&p) {
            let raw = fetch_registry_from_url(&p).await?;
            return parse_registry_addons(&raw);
        }

        let explicit_path = std::path::PathBuf::from(&p);
        if explicit_path.exists() {
            let raw = std::fs::read_to_string(explicit_path).map_err(|e| e.to_string())?;
            return parse_registry_addons(&raw);
        }

        return Err(format!("Explicit registry path not found: {p}"));
    }

    let mut last_remote_error = None;
    for url in registry_url_candidates() {
        match fetch_registry_from_url(&url).await {
            Ok(raw) => match parse_registry_addons(&raw) {
                Ok(parsed) => return Ok(parsed),
                Err(e) => {
                    last_remote_error = Some(format!("{url}: {e}"));
                }
            },
            Err(e) => {
                last_remote_error = Some(format!("{url}: {e}"));
            }
        }
    }

    if let Some(err) = last_remote_error {
        return Err(format!("Remote registry failed: {err}"));
    }

    Err("No registry URL configured".to_string())
}

// ── Window bounds restore ─────────────────────────────────────────────────────
//
// The overlay window position/size is saved by the frontend (debounced) under
// this key in settings.json. We restore it here in Rust, before the window is
// shown, so there's no visible jump from the centered default to the saved spot.

const WINDOW_BOUNDS_KEY: &str = "EXILECOMPASS_WINDOW_BOUNDS_V1";

#[derive(serde::Deserialize)]
struct WindowBounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

/// Apply the last saved window bounds, if any look sane and land on a monitor.
/// Silently leaves the window centered (its build default) when there's nothing
/// valid to restore — e.g. first run, or a saved spot that's now fully off-screen
/// because a monitor was unplugged.
fn restore_window_bounds(app: &AppHandle, window: &WebviewWindow) {
    let Some(raw) = read_setting(app, WINDOW_BOUNDS_KEY) else {
        return;
    };
    let Ok(b) = serde_json::from_str::<WindowBounds>(&raw) else {
        return;
    };
    // Reject degenerate sizes (a collapsed/zeroed save would lose the window).
    if b.width < 200 || b.height < 200 {
        return;
    }

    // Only restore the position if the window would be at least partially visible
    // on some connected monitor; otherwise keep the centered default.
    let on_monitor = window
        .available_monitors()
        .map(|monitors| {
            monitors.iter().any(|m| {
                let pos = m.position();
                let size = m.size();
                let (mx, my) = (pos.x, pos.y);
                let (mw, mh) = (size.width as i32, size.height as i32);
                let (bw, bh) = (b.width as i32, b.height as i32);
                // Axis-aligned overlap between the saved rect and this monitor.
                b.x < mx + mw && b.x + bw > mx && b.y < my + mh && b.y + bh > my
            })
        })
        .unwrap_or(false);

    let _ = window.set_size(tauri::PhysicalSize::new(b.width, b.height));
    if on_monitor {
        let _ = window.set_position(tauri::PhysicalPosition::new(b.x, b.y));
    }
}

// ── Log file detection ────────────────────────────────────────────────────────

/// Locate Client.txt for "poe1" | "poe2", cheapest/most-precise first. Never
/// brute-forces drives — every tier asks something that already knows.
#[tauri::command]
async fn detect_log_file(game: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || find_log_file(game))
        .await
        .ok()
        .flatten()
}

fn find_log_file(game: String) -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        if let Some(path) = detect_log_from_game_window(&game) {
            return Some(path);
        }
        if let Some(path) = detect_log_from_ggg_registry_windows(&game) {
            return Some(path);
        }
    }

    for path in steam_library_log_paths(&game) {
        if std::path::Path::new(&path).exists() {
            return Some(path);
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Some(path) = detect_log_from_uninstall_registry_windows(&game) {
            return Some(path);
        }
        if let Some(path) = detect_log_from_shortcuts_windows(&game) {
            return Some(path);
        }
    }

    for path in candidate_log_paths(&game) {
        if std::path::Path::new(&path).exists() {
            return Some(path);
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn client_log_in(dir: &std::path::Path) -> Option<String> {
    let candidate = dir.join("logs").join("Client.txt");
    candidate.exists().then(|| candidate.to_string_lossy().into_owned())
}

/// Runs a PowerShell command hidden (`-WindowStyle Hidden` + CREATE_NO_WINDOW,
/// so no console flash) and returns its trimmed stdout, or None.
#[cfg(target_os = "windows")]
fn run_powershell_hidden(script: &str) -> Option<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let output = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() { None } else { Some(text) }
}

/// The running game's own exe: window title → PID → image path. A process-name
/// prefix can't tell PoE1 from PoE2 (both ship as PathOfExile*.exe); the title can.
#[cfg(target_os = "windows")]
fn detect_log_from_game_window(game: &str) -> Option<String> {
    let window = find_window_for_game(game)?;
    let exe = overlay_core::window_exe_path(window.hwnd)?;
    client_log_in(std::path::Path::new(&exe).parent()?)
}

#[cfg(target_os = "windows")]
fn read_hkcu_string(subkey: &str, value: &str) -> Option<String> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (subkey, value) = (wide(subkey), wide(value));
    let mut len: u32 = 0;
    let rc = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut len,
        )
    };
    if rc != 0 || len < 2 {
        return None;
    }
    let mut buf = vec![0u16; (len as usize).div_ceil(2)];
    let rc = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            buf.as_mut_ptr().cast(),
            &mut len,
        )
    };
    if rc != 0 {
        return None;
    }
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    let text = String::from_utf16_lossy(&buf[..end]).trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// GGG's standalone launcher records its directory only here; its uninstall
/// entries (Burn bundle + MSI) leave InstallLocation empty.
#[cfg(target_os = "windows")]
fn detect_log_from_ggg_registry_windows(game: &str) -> Option<String> {
    let subkey = format!(r"Software\GrindingGearGames\{}", game_display_name(game));
    let dir = read_hkcu_string(&subkey, "InstallLocation")?;
    client_log_in(std::path::Path::new(&dir))
}

/// Uninstall-hive InstallLocation, for installers that fill it in.
#[cfg(target_os = "windows")]
fn detect_log_from_uninstall_registry_windows(game: &str) -> Option<String> {
    let filter = if game == "poe1" {
        "$_.DisplayName -like 'Path of Exile*' -and $_.DisplayName -notlike 'Path of Exile 2*' -and $_.InstallLocation"
    } else {
        "$_.DisplayName -like 'Path of Exile 2*' -and $_.InstallLocation"
    };
    let script = format!(
        "$keys = @(\
           'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',\
           'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',\
           'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'\
         ); \
         (Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object {{ {filter} }} | Select-Object -First 1).InstallLocation"
    );
    let install_dir = run_powershell_hidden(&script)?;
    client_log_in(std::path::Path::new(&install_dir))
}

/// Start Menu / desktop shortcuts are machine-wide, so they also cover an
/// install made under a different Windows user account.
#[cfg(target_os = "windows")]
fn detect_log_from_shortcuts_windows(game: &str) -> Option<String> {
    let script = "$sh = New-Object -ComObject WScript.Shell; \
        Get-ChildItem \"$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\", \
          \"$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\", \
          \"$env:PUBLIC\\Desktop\", \"$env:USERPROFILE\\Desktop\" \
          -Recurse -Filter 'Path of Exile*.lnk' -ErrorAction SilentlyContinue | \
        ForEach-Object { $_.BaseName + '|' + $sh.CreateShortcut($_.FullName).TargetPath }";
    let output = run_powershell_hidden(script)?;
    output.lines().find_map(|line| {
        let (name, target) = line.split_once('|')?;
        let is_poe2 = name.trim().starts_with("Path of Exile 2");
        if is_poe2 != (game != "poe1") {
            return None;
        }
        client_log_in(std::path::Path::new(target.trim()).parent()?)
    })
}

/// Every Client.txt path implied by the user's *actual* configured Steam
/// library folders (parsed from Steam's own `libraryfolders.vdf`), covering
/// any drive/mount without guessing. A second library on a bigger/faster
/// drive is an extremely common real-world Steam setup that a hardcoded
/// candidate list can never reach.
fn steam_library_log_paths(game: &str) -> Vec<String> {
    let steam_dir = if game == "poe1" { "Path of Exile" } else { "Path of Exile 2" };
    let mut out = Vec::new();
    for steam_root in steam_install_roots() {
        let vdf = steam_root.join("steamapps").join("libraryfolders.vdf");
        for lib in parse_steam_library_paths(&vdf) {
            out.push(
                std::path::Path::new(&lib)
                    .join("steamapps")
                    .join("common")
                    .join(steam_dir)
                    .join("logs")
                    .join("Client.txt")
                    .to_string_lossy()
                    .into_owned(),
            );
        }
    }
    out
}

/// Candidate Steam install directories to look for `libraryfolders.vdf` in.
/// Steam's own install dir always counts as one of its library folders, so
/// finding it via the registry (Windows) or its well-known config paths
/// (Linux, including the Flatpak sandbox location) is enough to then read
/// every *other* library folder the user has added, on any drive/mount.
fn steam_install_roots() -> Vec<std::path::PathBuf> {
    let mut roots: Vec<std::path::PathBuf> = Vec::new();

    #[cfg(target_os = "windows")]
    {
        if let Some(path) = steam_path_from_registry_windows() {
            roots.push(std::path::PathBuf::from(path));
        }
        roots.push(std::path::PathBuf::from(r"C:\Program Files (x86)\Steam"));
        roots.push(std::path::PathBuf::from(r"C:\Program Files\Steam"));
    }

    #[cfg(target_os = "linux")]
    {
        let home = std::env::var("HOME").unwrap_or_default();
        let data_home = std::env::var("XDG_DATA_HOME").unwrap_or_else(|_| format!("{home}/.local/share"));
        roots.push(std::path::PathBuf::from(format!("{data_home}/Steam")));
        roots.push(std::path::PathBuf::from(format!("{home}/.steam/steam")));
        roots.push(std::path::PathBuf::from(format!(
            "{home}/.var/app/com.valvesoftware.Steam/data/Steam"
        )));
    }

    roots.retain(|p| p.join("steamapps").join("libraryfolders.vdf").is_file());
    roots
}

#[cfg(target_os = "windows")]
fn steam_path_from_registry_windows() -> Option<String> {
    read_hkcu_string(r"Software\Valve\Steam", "SteamPath")
}

/// Minimal VDF (Valve Data Format) extractor — just pulls `"path"  "<value>"`
/// lines out of `libraryfolders.vdf` rather than implementing a full VDF
/// parser, which is all this needs. VDF escapes backslashes as `\\`.
fn parse_steam_library_paths(vdf_path: &std::path::Path) -> Vec<String> {
    let Ok(content) = std::fs::read_to_string(vdf_path) else {
        return Vec::new();
    };
    content
        .lines()
        .filter_map(|line| {
            let trimmed = line.trim();
            if !trimmed.starts_with("\"path\"") {
                return None;
            }
            let rest = &trimmed["\"path\"".len()..];
            let mut parts = rest.splitn(3, '"');
            parts.next(); // whitespace before the opening quote
            let value = parts.next()?;
            Some(value.replace("\\\\", "\\"))
        })
        .collect()
}

fn candidate_log_paths(game: &str) -> Vec<String> {
    let mut paths = Vec::new();
    let name = game_display_name(game); // "Path of Exile" | "Path of Exile 2"
    let steam_dir = if game == "poe1" {
        "Path of Exile"
    } else {
        "Path of Exile 2"
    };

    #[cfg(target_os = "windows")]
    {
        for var in &["PROGRAMFILES(X86)", "PROGRAMFILES"] {
            if let Ok(root) = std::env::var(var) {
                paths.push(format!(
                    r"{root}\Grinding Gear Games\{name}\logs\Client.txt"
                ));
                paths.push(format!(
                    r"{root}\Steam\steamapps\common\{steam_dir}\logs\Client.txt"
                ));
            }
        }
        // Hard-coded fallbacks in case env vars are absent
        for base in [
            r"C:\Program Files (x86)",
            r"C:\Program Files",
        ] {
            paths.push(format!(r"{base}\Grinding Gear Games\{name}\logs\Client.txt"));
            paths.push(format!(
                r"{base}\Steam\steamapps\common\{steam_dir}\logs\Client.txt"
            ));
        }
    }

    #[cfg(target_os = "linux")]
    {
        let home = std::env::var("HOME").unwrap_or_default();
        let data_home = std::env::var("XDG_DATA_HOME")
            .unwrap_or_else(|_| format!("{home}/.local/share"));
        let wine_dir = if game == "poe1" {
            "path-of-exile"
        } else {
            "path-of-exile-2"
        };

        paths.extend([
            format!("{data_home}/Steam/steamapps/common/{steam_dir}/logs/Client.txt"),
            format!("{home}/.steam/steam/steamapps/common/{steam_dir}/logs/Client.txt"),
            format!("{home}/.var/app/com.valvesoftware.Steam/.local/share/Steam/steamapps/common/{steam_dir}/logs/Client.txt"),
            format!("{home}/Games/{wine_dir}/drive_c/Program Files/Grinding Gear Games/{name}/logs/Client.txt"),
            format!("{home}/.wine/drive_c/Program Files/Grinding Gear Games/{name}/logs/Client.txt"),
        ]);
    }

    paths
}

// ── Log file tail-reading ─────────────────────────────────────────────────────

#[derive(serde::Serialize)]
struct LogTailResult {
    lines: Vec<String>,
    file_size: u64,
    /// Where the next read should start: just past the last complete line.
    next_offset: u64,
}

/// Most of a backlog to replay after the overlay was closed while the game
/// wrote to the log; anything older is skipped. Client.txt never rotates, so
/// an uncapped gap can reach hundreds of MB.
const MAX_LOG_CATCHUP_BYTES: u64 = 2 * 1024 * 1024;

/// Read the complete lines added to a log file since `from_byte`.
/// If the file is smaller than `from_byte` (truncated/rotated), `file_size`
/// will be less than `from_byte` and the caller should reset its offset.
#[tauri::command]
async fn read_log_tail(path: String, from_byte: u64) -> Result<LogTailResult, String> {
    tauri::async_runtime::spawn_blocking(move || read_log_tail_blocking(&path, from_byte))
        .await
        .map_err(|e| e.to_string())?
}

fn read_log_tail_blocking(path: &str, from_byte: u64) -> Result<LogTailResult, String> {
    use std::fs::File;
    use std::io::{Read, Seek, SeekFrom};

    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let file_size = file.metadata().map_err(|e| e.to_string())?.len();

    if from_byte >= file_size {
        return Ok(LogTailResult { lines: vec![], file_size, next_offset: file_size });
    }

    let capped = file_size - from_byte > MAX_LOG_CATCHUP_BYTES;
    let start = if capped { file_size - MAX_LOG_CATCHUP_BYTES } else { from_byte };
    file.seek(SeekFrom::Start(start)).map_err(|e| e.to_string())?;
    let mut buf = Vec::with_capacity((file_size - start) as usize);
    file.take(file_size - start).read_to_end(&mut buf).map_err(|e| e.to_string())?;

    let skip = if capped { buf.iter().position(|&b| b == b'\n').map_or(buf.len(), |i| i + 1) } else { 0 };
    let end = buf.iter().rposition(|&b| b == b'\n').map_or(skip, |i| (i + 1).max(skip));

    let lines = buf[skip..end]
        .split(|&b| b == b'\n')
        .filter(|l| !l.is_empty())
        .map(|l| String::from_utf8_lossy(l.strip_suffix(b"\r").unwrap_or(l)).into_owned())
        .collect();

    Ok(LogTailResult { lines, file_size, next_offset: start + end as u64 })
}

/// Read an entire UTF-8 text file (used for importing GGG `.build` files).
#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

/// Kept alive for the session: on Linux the copied text is served by this
/// handle and disappears when it is dropped.
static CLIPBOARD: Mutex<Option<arboard::Clipboard>> = Mutex::new(None);

/// Put `text` on the system clipboard. The webview's `navigator.clipboard`
/// refuses unless the overlay has focus, and for a voice command the game has it.
#[tauri::command]
fn copy_text(text: String) -> Result<(), String> {
    let mut slot = CLIPBOARD.lock().unwrap_or_else(|e| e.into_inner());
    if slot.is_none() {
        *slot = Some(arboard::Clipboard::new().map_err(|e| e.to_string())?);
    }
    slot.as_mut().unwrap().set_text(text).map_err(|e| e.to_string())
}

// ── Build folder library ──────────────────────────────────────────────────────

#[derive(serde::Serialize)]
struct BuildFileEntry {
    name: String,
    path: String,
    /// Last-modified time in milliseconds since the Unix epoch (for sorting).
    modified: u64,
    author: Option<String>,
    /// Raw GGG ascendancy id, e.g. "Mercenary2" (class name + ascendancy index).
    ascendancy: Option<String>,
}

/// A real `.build` file is a few KB of JSON; skip anything far bigger.
const MAX_BUILD_META_BYTES: u64 = 4 * 1024 * 1024;

/// The `author`/`ascendancy` fields of a `.build` file, for grouping the picker.
/// Unreadable or malformed files simply group as unknown.
fn read_build_meta(path: &std::path::Path) -> (Option<String>, Option<String>) {
    let Ok(text) = std::fs::read_to_string(path) else {
        return (None, None);
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) else {
        return (None, None);
    };
    let field = |key: &str| {
        json.get(key)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    (field("author"), field("ascendancy"))
}

/// List the `.build` files in a folder (e.g. the GGG BuildPlanner directory),
/// newest first. Used by the Build tab's build-library picker.
#[tauri::command]
async fn list_build_files(dir: String) -> Result<Vec<BuildFileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || read_build_files(&dir))
        .await
        .map_err(|e| e.to_string())?
}

fn read_build_files(dir: &str) -> Result<Vec<BuildFileEntry>, String> {
    use std::time::UNIX_EPOCH;

    let entries = std::fs::read_dir(dir).map_err(|e| e.to_string())?;
    let mut builds = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        // `.build` only, case-insensitive.
        let is_build = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("build"))
            .unwrap_or(false);
        if !is_build {
            continue;
        }

        let name = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();

        let meta = entry.metadata().ok();

        let modified = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        let (author, ascendancy) = match meta.as_ref().map(|m| m.len()) {
            Some(len) if len <= MAX_BUILD_META_BYTES => read_build_meta(&path),
            _ => (None, None),
        };

        builds.push(BuildFileEntry {
            name,
            path: path.to_string_lossy().into_owned(),
            modified,
            author,
            ascendancy,
        });
    }

    builds.sort_by(|a, b| b.modified.cmp(&a.modified));
    Ok(builds)
}

/// Return the default GGG BuildPlanner folder
/// (`<Documents>/My Games/<game>/BuildPlanner`) if it exists.
#[tauri::command]
fn detect_build_folder(app: AppHandle, game: String) -> Option<String> {
    let docs = app.path().document_dir().ok()?;
    let folder = docs
        .join("My Games")
        .join(game_display_name(&game))
        .join("BuildPlanner");
    if folder.is_dir() {
        Some(folder.to_string_lossy().into_owned())
    } else {
        None
    }
}

// ── pobb.in fetch (bypasses browser CORS) ────────────────────────────────────

/// Fetch the raw PoB export code for a given pobb.in build ID.
/// Done from Rust so browser CORS restrictions don't apply.
#[tauri::command]
async fn fetch_pobb_code(build_id: String) -> Result<String, String> {
    let url = format!("https://pobb.in/{}/raw", build_id);
    let client = http_client_redirects()?;

    let response = client
        .get(&url)
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| format!("Network error fetching pobb.in: {e}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "pobb.in returned HTTP {} — paste the export code directly instead",
            response.status()
        ));
    }

    response.text().await.map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AddonFetchResponse {
    status: u16,
    body: String,
    /// Unix ms when the body was downloaded; only `addons_fetch_cached` sets it.
    #[serde(skip_serializing_if = "Option::is_none")]
    fetched_at: Option<u64>,
}

fn unix_ms(time: std::time::SystemTime) -> Option<u64> {
    let since = time.duration_since(std::time::UNIX_EPOCH).ok()?;
    u64::try_from(since.as_millis()).ok()
}

/// Reads a body but gives up at the first chunk past `max`, so a huge or endless response never fills memory.
pub(crate) async fn read_body_capped(
    mut response: reqwest::Response,
    max: usize,
    too_large: &str,
) -> Result<Vec<u8>, String> {
    if response.content_length().is_some_and(|n| n > max as u64) {
        return Err(too_large.to_string());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if body.len() + chunk.len() > max {
            return Err(too_large.to_string());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

#[tauri::command]
async fn addons_fetch_text(url: String) -> Result<AddonFetchResponse, String> {
    if !url.starts_with("https://") {
        return Err("Only https:// URLs are allowed".to_string());
    }
    let client = http_client_no_redirect()?;
    let response = client
        .get(&url)
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| format!("Network error: {e}"))?;
    let status = response.status().as_u16();
    let bytes = read_body_capped(response, ADDON_TEXT_MAX_BYTES, "Response too large").await?;
    let body = String::from_utf8_lossy(&bytes).into_owned();
    Ok(AddonFetchResponse { status, body, fetched_at: None })
}

#[derive(serde::Serialize)]
struct AddonRequestResponse {
    status: u16,
    headers: std::collections::HashMap<String, String>,
    body: String,
}

const ADDON_REQUEST_MAX_BODY: usize = 64 * 1024;
const ADDON_REQUEST_MAX_RESPONSE: usize = 4 * 1024 * 1024;

/// Request headers an add-on may set. Anything that could attach credentials
/// (`Cookie`, `Authorization`) or disguise who is calling (`User-Agent`,
/// `X-Powered-By`) is rejected outright rather than dropped, so an add-on
/// never believes it sent one.
const ADDON_REQUEST_HEADERS: [&str; 2] = ["accept", "content-type"];

/// Response headers handed back to add-on code. Rate-limit state is the whole
/// reason this method exists; `Set-Cookie` and friends must never cross.
fn addon_response_header_allowed(name: &str) -> bool {
    name.starts_with("x-rate-limit-") || matches!(name, "retry-after" | "content-type")
}

/// HTTPS request for an add-on panel: `addons_fetch_text` plus a POST body and
/// the response headers a rate limiter needs. Both exist because of the trade
/// API — its search endpoint rejects GET, and its `X-Rate-Limit-*` headers are
/// a correctness requirement (ignoring them gets the user's IP banned from
/// trade for up to an hour), not telemetry. The Svelte bridge checks the
/// add-on's `network.request:<host>` permission before calling this. Same
/// https-only, no-redirect, host-set-User-Agent rules as `addons_fetch_text`.
#[tauri::command]
async fn addons_request(
    url: String,
    method: Option<String>,
    headers: Option<std::collections::HashMap<String, String>>,
    body: Option<String>,
) -> Result<AddonRequestResponse, String> {
    if !url.starts_with("https://") {
        return Err("Only https:// URLs are allowed".to_string());
    }
    let method = match method.unwrap_or_default().to_ascii_uppercase().as_str() {
        "" | "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        other => return Err(format!("Method not allowed: {other}")),
    };
    let body = body.unwrap_or_default();
    if body.len() > ADDON_REQUEST_MAX_BODY {
        return Err("Request body too large".to_string());
    }

    let client = http_client_no_redirect()?;

    let mut request = client
        .request(method, &url)
        .timeout(std::time::Duration::from_secs(20))
        .header("X-Powered-By", "ExileCompass");
    for (name, value) in headers.unwrap_or_default() {
        let lower = name.trim().to_ascii_lowercase();
        if !ADDON_REQUEST_HEADERS.contains(&lower.as_str()) {
            return Err(format!("Request header not allowed: {name}"));
        }
        let value = reqwest::header::HeaderValue::from_str(&value)
            .map_err(|_| format!("Invalid value for header: {name}"))?;
        request = request.header(lower, value);
    }
    if !body.is_empty() {
        request = request.body(body);
    }

    let response = request
        .send()
        .await
        .map_err(|e| format!("Network error: {e}"))?;
    let status = response.status().as_u16();
    let headers = response
        .headers()
        .iter()
        .filter(|(name, _)| addon_response_header_allowed(name.as_str()))
        .filter_map(|(name, value)| {
            value
                .to_str()
                .ok()
                .map(|v| (name.as_str().to_string(), v.to_string()))
        })
        .collect();
    let bytes = read_body_capped(response, ADDON_REQUEST_MAX_RESPONSE, "Response too large").await?;
    Ok(AddonRequestResponse {
        status,
        headers,
        body: String::from_utf8_lossy(&bytes).into_owned(),
    })
}

const ADDON_IMAGE_CACHE_TTL: std::time::Duration = std::time::Duration::from_secs(7 * 24 * 60 * 60);
const ADDON_IMAGE_MAX_BYTES: usize = 2 * 1024 * 1024;
const ADDON_IMAGE_EXTS: [(&str, &str); 5] = [
    ("image/png", "png"),
    ("image/webp", "webp"),
    ("image/jpeg", "jpg"),
    ("image/gif", "gif"),
    ("image/svg+xml", "svg"),
];

fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (chunk[0] as u32) << 16
            | (*chunk.get(1).unwrap_or(&0) as u32) << 8
            | *chunk.get(2).unwrap_or(&0) as u32;
        out.push(TABLE[(n >> 18) as usize & 63] as char);
        out.push(TABLE[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { TABLE[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[n as usize & 63] as char } else { '=' });
    }
    out
}

fn addon_image_cache_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = addons_dir(app)?.join("cache");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn is_within_ttl(path: &std::path::Path, ttl: std::time::Duration) -> bool {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .map(|t| t.elapsed().map(|age| age < ttl).unwrap_or(true))
        .unwrap_or(false)
}

fn is_fresh(path: &std::path::Path) -> bool {
    is_within_ttl(path, ADDON_IMAGE_CACHE_TTL)
}

fn sweep_cache_dir(dir: &std::path::Path, ttl: std::time::Duration) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() && !is_within_ttl(&path, ttl) {
                let _ = std::fs::remove_file(&path);
            }
        }
    }
}

/// Drop expired cache files. Once per process is enough — the cache is small.
fn sweep_image_cache(dir: &std::path::Path) {
    static SWEPT: std::sync::Once = std::sync::Once::new();
    SWEPT.call_once(|| {
        sweep_cache_dir(dir, ADDON_IMAGE_CACHE_TTL);
        let text_dir = dir.join("text");
        if text_dir.is_dir() {
            sweep_cache_dir(&text_dir, std::time::Duration::from_secs(ADDON_TEXT_CACHE_MAX_AGE));
        }
    });
}

/// Image fetch for add-on panels, cached on disk. The sandboxed iframe's opaque
/// origin keeps Chromium from using its HTTP cache for anything the panel loads,
/// so without this every reopen of a panel re-downloads every icon. Same URL
/// rules as `addons_fetch_text`; returns a `data:` URL.
#[tauri::command]
async fn addons_fetch_image(app: AppHandle, url: String) -> Result<String, String> {
    if !url.starts_with("https://") {
        return Err("Only https:// URLs are allowed".to_string());
    }
    let dir = addon_image_cache_dir(&app)?;
    sweep_image_cache(&dir);

    let key = addon_cache_key(&url);
    for (mime, ext) in ADDON_IMAGE_EXTS {
        let path = dir.join(format!("{key}.{ext}"));
        if !path.is_file() {
            continue;
        }
        if is_fresh(&path) {
            if let Ok(bytes) = std::fs::read(&path) {
                return Ok(format!("data:{mime};base64,{}", base64_encode(&bytes)));
            }
        }
        let _ = std::fs::remove_file(&path);
    }

    let client = http_client_no_redirect()?;
    let response = client
        .get(&url)
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
        .map_err(|e| format!("Network error: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }
    let mime = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(';').next().unwrap_or("").trim().to_ascii_lowercase())
        .unwrap_or_default();
    let (mime, ext) = ADDON_IMAGE_EXTS
        .into_iter()
        .find(|(m, _)| *m == mime)
        .ok_or_else(|| format!("Not an image ({mime})"))?;
    let bytes = read_body_capped(response, ADDON_IMAGE_MAX_BYTES, "Image too large").await?;
    let _ = write_file_atomic(&dir.join(format!("{key}.{ext}")), &bytes);
    Ok(format!("data:{mime};base64,{}", base64_encode(&bytes)))
}

const ADDON_TEXT_CACHE_MAX_AGE: u64 = 30 * 24 * 60 * 60;
const ADDON_TEXT_MAX_BYTES: usize = 8 * 1024 * 1024;

/// Stable per-URL cache filename (FNV-1a 64-bit, independent of Rust toolchain version).
fn addon_cache_key(url: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in url.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

#[tauri::command]
async fn addons_fetch_cached(
    app: AppHandle,
    url: String,
    max_age_secs: Option<u64>,
) -> Result<AddonFetchResponse, String> {
    if !url.starts_with("https://") {
        return Err("Only https:// URLs are allowed".to_string());
    }
    let max_age = std::time::Duration::from_secs(
        max_age_secs.unwrap_or(24 * 60 * 60).clamp(60, ADDON_TEXT_CACHE_MAX_AGE),
    );
    let cache_root = addon_image_cache_dir(&app)?;
    sweep_image_cache(&cache_root);
    let dir = cache_root.join("text");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{}.txt", addon_cache_key(&url)));

    let modified = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
    let cached_at = modified.and_then(unix_ms);
    if modified.and_then(|t| t.elapsed().ok()).is_some_and(|age| age < max_age) {
        if let Ok(body) = std::fs::read_to_string(&path) {
            return Ok(AddonFetchResponse { status: 200, body, fetched_at: cached_at });
        }
    }

    let client = http_client_no_redirect()?;
    let response = match client
        .get(&url)
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
    {
        Ok(response) => response,
        Err(e) => {
            return match std::fs::read_to_string(&path) {
                Ok(body) => Ok(AddonFetchResponse { status: 200, body, fetched_at: cached_at }),
                Err(_) => Err(format!("Network error: {e}")),
            };
        }
    };
    let status = response.status().as_u16();
    let bytes = read_body_capped(response, ADDON_TEXT_MAX_BYTES, "Response too large").await?;
    let body = String::from_utf8_lossy(&bytes).into_owned();
    if status == 200 {
        let _ = write_file_atomic(&path, body.as_bytes());
    }
    Ok(AddonFetchResponse { status, body, fetched_at: unix_ms(std::time::SystemTime::now()) })
}

// ── Commands ──────────────────────────────────────────────────────────────────

/// Return the current game window info (for whichever game is active) without attaching.
#[tauri::command]
fn find_game_window(state: State<'_, OverlayState>) -> Option<WindowInfo> {
    find_window_for_game(&state.active_game.lock().unwrap())
}

/// Switch which game the overlay targets ("poe1" | "poe2"). Takes effect on the
/// next attach/status check — does not itself move or detach anything.
#[tauri::command]
fn set_active_game(state: State<'_, OverlayState>, game: String) {
    *state.active_game.lock().unwrap() = game;
}

/// Find and remember the active game's window handle. Does not move or resize the overlay.
#[tauri::command]
fn attach_to_game(state: State<'_, OverlayState>) -> Result<WindowInfo, String> {
    let game = state.active_game.lock().unwrap().clone();
    let info = find_window_for_game(&game)
        .ok_or_else(|| format!("{} window not found", game_display_name(&game)))?;
    *state.game_hwnd.lock().unwrap() = Some(info.hwnd);
    // Auto-hide triggers only fire while this window is foreground.
    overlay_core::set_hook_foreground_target(info.hwnd);
    Ok(info)
}

/// Detach the overlay from the game window (stop tracking it).
#[tauri::command]
fn detach_from_game(state: State<'_, OverlayState>) {
    *state.game_hwnd.lock().unwrap() = None;
    // No game tracked → disable triggers so stray keypresses can't hide the overlay.
    overlay_core::set_hook_foreground_target(0);
}

// ── Auto-hide triggers ────────────────────────────────────────────────────────

/// A trigger chord sent from the frontend (key already resolved to a Windows VK).
#[derive(serde::Deserialize)]
struct TriggerChord {
    vk: u32,
    ctrl: bool,
    shift: bool,
    alt: bool,
}

/// Replace the set of game keybinds that auto-hide the overlay. The low-level
/// keyboard hook observes these without consuming the keystroke.
#[tauri::command]
fn set_overlay_triggers(chords: Vec<TriggerChord>) {
    let chords = chords
        .into_iter()
        .map(|c| KeyChord {
            vk: c.vk,
            ctrl: c.ctrl,
            shift: c.shift,
            alt: c.alt,
        })
        .collect();
    overlay_core::set_trigger_chords(chords);
}

/// Toggle click-through / interactive mode for the overlay.
/// In click-through mode the overlay is visible but all mouse events pass to the game.
#[tauri::command]
fn set_click_through(
    window: WebviewWindow,
    state: State<'_, OverlayState>,
    enabled: bool,
) -> Result<(), String> {
    window
        .set_ignore_cursor_events(enabled)
        .map_err(|e| e.to_string())?;
    *state.click_through.lock().unwrap() = enabled;
    Ok(())
}

// ── Secondary overlay widget windows ─────────────────────────────────────────
//
// Glanceable HUDs (Act-Decoder, PoB tree overlay, macro wheel, etc.) need to
// float over the game independently of whichever tab is active in the main
// window, and need their own independent click-through state — Tauri's
// `set_ignore_cursor_events` is all-or-nothing per window, so one shared
// overlay window can't do this. Each widget gets its own always-on-top,
// borderless, transparent `WebviewWindow` pointed at the `/widget` route
// (`?widget=<id>` tells the frontend which widget to render); labels must be
// prefixed `widget-` to match the `widget-*` capability.

/// Create (or no-op if already open) a secondary overlay widget window.
/// `label` must be unique per widget instance (prefix `widget-`); `widget` is
/// the id the frontend's `/widget` route reads to pick what to render.
// `async fn` here is load-bearing, not cosmetic: this command is invoked from
// the WebView2 IPC callback, which runs on the main UI thread. A plain `fn`
// command executes inline on that same thread, and `WebviewWindowBuilder::build()`
// needs the main thread's message loop free to pump WebView2's async
// environment setup — calling it while already inside that thread's IPC
// callback deadlocks (window frame appears, content never loads, no
// panic/error). Marking this `async` dispatches it onto Tauri's async runtime
// instead, off the UI thread, so `build()` can complete normally.
#[tauri::command]
async fn create_widget_window(
    app: AppHandle,
    state: State<'_, OverlayState>,
    label: String,
    widget: String,
    x: Option<i32>,
    y: Option<i32>,
) -> Result<(), String> {
    if app.get_webview_window(&label).is_some() {
        return Ok(());
    }

    let url = tauri::WebviewUrl::App(format!("widget?widget={widget}").into());
    let window = tauri::WebviewWindowBuilder::new(&app, &label, url)
        .title(APP_NAME)
        .inner_size(320.0, 260.0)
        .decorations(false)
        .transparent(want_transparent())
        .always_on_top(true)
        .resizable(true)
        .shadow(false)
        .skip_taskbar(true)
        .center()
        .build()
        .map_err(|e| e.to_string())?;

    if let (Some(px), Some(py)) = (x, y) {
        let on_monitor = window
            .available_monitors()
            .map(|monitors| {
                monitors.iter().any(|m| {
                    let pos = m.position();
                    let size = m.size();
                    px < pos.x + size.width as i32
                        && px + 320 > pos.x
                        && py < pos.y + size.height as i32
                        && py + 260 > pos.y
                })
            })
            .unwrap_or(false);
        if on_monitor {
            let _ = window.set_position(tauri::PhysicalPosition::new(px, py));
        }
    }

    let click_through = *state.click_through.lock().unwrap_or_else(|e| e.into_inner());
    if click_through {
        let _ = window.set_ignore_cursor_events(true);
    }
    Ok(())
}

/// Bring the attached game window to the foreground.
#[tauri::command]
fn focus_game(state: State<'_, OverlayState>) -> bool {
    let hwnd = *state.game_hwnd.lock().unwrap();
    match hwnd {
        Some(h) if is_window_alive(h) => focus_window(h),
        _ => false,
    }
}

/// Dev/testing bypass for PoE2 process/window detection.
///
/// Enabled when either:
/// - `EXILECOMPASS_NO_DETECT` environment variable is set (non-empty), or
/// - `--no-detect` appears in app arguments (for `tauri dev -- --no-detect`).
fn no_detect_mode() -> bool {
    std::env::var_os("EXILECOMPASS_NO_DETECT").is_some()
        || std::env::args().any(|arg| arg == "--no-detect")
}

/// Return current overlay status for the frontend.
#[tauri::command]
fn get_overlay_status(state: State<'_, OverlayState>) -> serde_json::Value {
    let hwnd = *state.game_hwnd.lock().unwrap();
    let click_through = *state.click_through.lock().unwrap();
    let game_alive = hwnd.map(is_window_alive).unwrap_or(false);
    let no_detect = no_detect_mode();

    serde_json::json!({
        "attached": hwnd.is_some() && game_alive,
        "clickThrough": click_through,
        // In no-detect mode we force the frontend out of the "waiting for game"
        // gate and skip auto-attach polling, so UI tools can be tested standalone.
        // While attached to a live window there's nothing to search for —
        // skip the once-a-second EnumWindows walk.
        "gameRunning": no_detect || game_alive || find_window_for_game(&state.active_game.lock().unwrap()).is_some(),
        // Only Windows can enumerate and attach to the PoE2 window. Elsewhere the
        // overlay runs standalone: the frontend skips the "waiting for game" gate
        // and the auto-attach polling, showing the tools immediately.
        "standalone": no_detect || cfg!(not(target_os = "windows")),
        // Whether the window was created transparent. When false (Linux default),
        // the frontend fills the backdrop opaque + squares the corners so the area
        // outside the rounded shell doesn't show the webview's white surface.
        "transparent": want_transparent(),
    })
}

/// Show and focus the main window once the frontend has painted its first frame.
#[tauri::command]
fn window_show_main(app: AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

// ── Crash logging ─────────────────────────────────────────────────────────────
//
// On Linux the app is usually launched without an attached console, so a panic
// or a failed `Builder::run` leaves the user with nothing to report. Persist the
// error to a file under the OS data dir (no AppHandle required) so it can be
// retrieved after the fact.

fn crash_log_dir() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("APPDATA")
            .map(|d| std::path::PathBuf::from(d).join(APP_NAME).join("logs"))
    }
    #[cfg(target_os = "linux")]
    {
        let data = std::env::var_os("XDG_DATA_HOME")
            .map(std::path::PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME")
                    .map(|h| std::path::PathBuf::from(h).join(".local").join("share"))
            });
        data.map(|d| d.join("exilecompass").join("logs"))
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        None
    }
}

fn write_crash_log(contents: &str) {
    if let Some(dir) = crash_log_dir() {
        if std::fs::create_dir_all(&dir).is_ok() {
            let _ = std::fs::write(dir.join("crash.txt"), contents);
        }
    }
    eprintln!("ExileCompass crashed: {contents}");
}

/// Decide whether the overlay window should be transparent.
/// Transparency relies on WebKitGTK's GPU compositing, which fails to initialize
/// on many Linux GPU/driver/Wayland combinations and is the most common reason
/// the app "won't open". Default it off on Linux; let users opt back in with
/// `EXILECOMPASS_TRANSPARENT=1` if their compositor handles it.
fn want_transparent() -> bool {
    if cfg!(target_os = "linux") {
        // Software rendering disables compositing, so transparency would paint
        // black — never request it in that mode.
        std::env::var_os("EXILECOMPASS_TRANSPARENT").is_some()
            && std::env::var_os("EXILECOMPASS_SOFTWARE_RENDER").is_none()
    } else {
        true
    }
}

/// Whether to force Mesa software rendering (`LIBGL_ALWAYS_SOFTWARE=1`).
///
/// This is OFF by default. Forcing llvmpipe was found to *cause* blank/white
/// windows on some stacks (notably when combined with disabled compositing),
/// and our known-good sibling project never forces it. Leave the GL stack alone
/// and only opt in when a user explicitly sets `EXILECOMPASS_SOFTWARE_RENDER=1`.
#[cfg(target_os = "linux")]
fn want_software_render() -> bool {
    std::env::var_os("EXILECOMPASS_SOFTWARE_RENDER").is_some()
}

// ── Entry point ───────────────────────────────────────────────────────────────

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    {
        // NOTE: This mirrors the minimal WebKitGTK recipe used by our known-good
        // sibling Tauri app. Earlier, heavier workarounds here (forcing
        // GDK_BACKEND=x11,wayland and LIBGL_ALWAYS_SOFTWARE=1) were themselves a
        // cause of blank/white windows — especially inside VMs — so they are gone.
        // Each remaining flag respects an explicit user override.

        // WebKitGTK ≥2.40 defaults to a DMA-BUF EGL renderer that aborts with
        // "Could not create default EGL display: EGL_BAD_PARAMETER" on many Linux
        // GPU/driver/compositor combos. Disable it before GTK initializes.
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
        // Disabling GPU compositing covers the remaining blank-window reports the
        // DMA-BUF flag alone doesn't. Skip it only when the user is opting into a
        // transparent overlay (which needs compositing) without software render.
        if (!want_transparent() || want_software_render())
            && std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none()
        {
            std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
        }

        // Software rendering is OFF unless explicitly requested. See
        // want_software_render() for why forcing it by default was harmful.
        if want_software_render() {
            std::env::set_var("LIBGL_ALWAYS_SOFTWARE", "1");
        }
    }

    // Persist panic info so headless Linux launches leave something to report.
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        write_crash_log(&info.to_string());
        default_hook(info);
    }));

    // reqwest shares the updater plugin's `rustls-no-provider` build, which panics on any client built before a provider is installed.
    let _ = rustls::crypto::ring::default_provider().install_default();

    let result = tauri::Builder::default()
        // Must be registered before any other plugin: it needs to intercept a
        // second launch before anything else (tray, global shortcuts, etc.)
        // sets up and potentially collides with the first instance's state —
        // e.g. the click-through global hotkey, which a second instance would
        // otherwise fail to register since the first instance still holds it.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(OverlayState::new())
        .manage(VoiceState::new())
        .manage(SettingsStore::default())
        .manage(TtsOfflineState::new())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Window is built here (not in tauri.conf.json) so transparency can be
            // decided per-platform. Keep these props in sync with the config notes.
            let window = tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::default())
                .title(APP_NAME)
                .inner_size(553.0, 680.0)
                .min_inner_size(328.0, 420.0)
                // Start hidden on Linux so we can reveal after the first frontend
                // paint (avoids white/blank first frame on some WebKitGTK stacks).
                .visible(!cfg!(target_os = "linux"))
                .decorations(false)
                .transparent(want_transparent())
                .always_on_top(true)
                .resizable(true)
                .shadow(false)
                .center()
                .build()?;

            // Restore the last saved position/size over the centered default,
            // before the window paints, so there's no visible jump.
            restore_window_bounds(&app.handle(), &window);

            #[cfg(target_os = "linux")]
            {
                // Show immediately rather than waiting for the frontend's
                // window_show_main signal. A WebKitGTK webview built in a hidden
                // window can have its render loop throttled so requestAnimationFrame
                // never fires (see tauri-apps/tauri#11856) — the reveal signal then
                // never arrives and the window is stuck blank. Our known-good
                // sibling app shows immediately on Linux for exactly this reason and
                // accepts a brief startup flash. The frontend's later
                // window_show_main call is harmless (show() is idempotent).
                let _ = window.show();
                let _ = window.set_focus();
            }

            // Install the global keyboard hook for auto-hide triggers. It emits
            // an event the frontend listens for; it never consumes the keystroke.
            let handle = app.handle().clone();
            overlay_core::start_keyboard_hook(move || {
                let _ = handle.emit("overlay-trigger", ());
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            find_game_window,
            set_active_game,
            attach_to_game,
            detach_from_game,
            set_click_through,
            set_overlay_triggers,
            create_widget_window,
            focus_game,
            get_overlay_status,
            detect_log_file,
            read_log_tail,
            read_text_file,
            copy_text,
            list_build_files,
            detect_build_folder,
            fetch_pobb_code,
            window_show_main,
            update_supported,
            store_get,
            store_set,
            store_remove,
            addons_list,
            addons_set_enabled,
            addons_set_pinned,
            addons_uninstall,
            addons_install_from_manifest,
            addons_install_from_registry,
            addons_read_panel,
            addons_load_registry,
            addons_fetch_text,
            addons_request,
            addons_fetch_cached,
            addons_fetch_image,
            voice_list_phrases,
            voice_list_input_devices,
            voice_is_listening,
            voice_start_listening,
            voice_stop_listening,
            tts_speak_sapi,
            tts_sapi_warm,
            tts_speak_elevenlabs,
            tts_list_elevenlabs_voices,
            tts_list_output_devices,
            tts_play_audio,
            tts_stop,
            tts_offline_voices,
            tts_offline_download,
            tts_offline_remove,
            tts_offline_speak,
            tts_set_elevenlabs_key_keychain,
            tts_get_elevenlabs_key_keychain,
            tts_delete_elevenlabs_key_keychain,
            account_begin_link,
            account_poll_link,
            account_status,
            account_unlink,
            account_poe_token,
            addons_poe_leagues,
            addons_poe_stash_list,
            addons_poe_stash_tab,
        ])
        .run(tauri::generate_context!());

    if let Err(e) = result {
        write_crash_log(&format!("error while running tauri application: {e}"));
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn serve_once(head: &'static str, chunks: Option<usize>) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 4096];
            let _ = std::io::Read::read(&mut stream, &mut buf);
            let _ = stream.write_all(head.as_bytes());
            let chunk = format!("{:x}\r\n{}\r\n", 64 * 1024, "a".repeat(64 * 1024));
            let mut sent = 0;
            while chunks.is_none_or(|n| sent < n) {
                if stream.write_all(chunk.as_bytes()).is_err() {
                    return;
                }
                sent += 1;
            }
            let _ = stream.write_all(b"0\r\n\r\n");
        });
        url
    }

    fn read_capped(url: &str, max: usize) -> Result<Vec<u8>, String> {
        let _ = rustls::crypto::ring::default_provider().install_default();
        tauri::async_runtime::block_on(async {
            let response = reqwest::Client::new().get(url).send().await.map_err(|e| e.to_string())?;
            read_body_capped(response, max, "too large").await
        })
    }

    const CHUNKED: &str = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n";

    #[test]
    fn capped_body_stops_an_endless_response() {
        let url = serve_once(CHUNKED, None);
        assert_eq!(read_capped(&url, 1024 * 1024), Err("too large".to_string()));
    }

    #[test]
    fn capped_body_rejects_a_declared_length_up_front() {
        let url = serve_once("HTTP/1.1 200 OK\r\nContent-Length: 999999999\r\n\r\n", Some(0));
        assert_eq!(read_capped(&url, 1024 * 1024), Err("too large".to_string()));
    }

    #[test]
    fn capped_body_returns_a_body_under_the_limit() {
        let url = serve_once(CHUNKED, Some(4));
        assert_eq!(read_capped(&url, 1024 * 1024).map(|b| b.len()), Ok(4 * 64 * 1024));
    }

    fn tail(path: &std::path::Path, from: u64) -> LogTailResult {
        tauri::async_runtime::block_on(read_log_tail(path.to_string_lossy().into_owned(), from)).unwrap()
    }

    fn temp_log(name: &str, content: &[u8]) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("exilecompass-test-{}-{name}.txt", std::process::id()));
        std::fs::write(&path, content).unwrap();
        path
    }

    #[test]
    fn log_tail_leaves_a_partial_line_for_the_next_poll() {
        let path = temp_log("partial", b"one\r\ntwo\r\nthr");
        let r = tail(&path, 0);
        assert_eq!(r.lines, ["one", "two"]);
        assert_eq!(r.next_offset, 10);

        std::fs::OpenOptions::new().append(true).open(&path).unwrap().write_all(b"ee\r\n").unwrap();
        let r = tail(&path, r.next_offset);
        assert_eq!(r.lines, ["three"]);
        assert_eq!(r.next_offset, r.file_size);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn log_tail_at_or_past_the_end_reads_nothing() {
        let path = temp_log("end", b"one\r\n");
        let r = tail(&path, 5);
        assert!(r.lines.is_empty());
        assert_eq!(r.next_offset, 5);
        let r = tail(&path, u64::MAX);
        assert!(r.lines.is_empty());
        assert_eq!(r.file_size, 5);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn log_tail_caps_a_long_backlog_at_a_line_boundary() {
        let line = b"2026/09/27 12:00:00 filler line\r\n";
        let count = (MAX_LOG_CATCHUP_BYTES as usize / line.len()) * 2;
        let mut content = line.repeat(count);
        content.extend_from_slice(b"last\r\n");
        let path = temp_log("cap", &content);
        let r = tail(&path, 0);
        assert_eq!(r.next_offset, content.len() as u64);
        assert_eq!(r.lines.last().map(String::as_str), Some("last"));
        assert!(r.lines[..r.lines.len() - 1].iter().all(|l| l == "2026/09/27 12:00:00 filler line"));
        assert!(r.lines.len() < count / 2 + 2);
        std::fs::remove_file(path).unwrap();
    }
}
