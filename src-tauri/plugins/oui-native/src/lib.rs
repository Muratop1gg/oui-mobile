//! Native extras for OUI Mobile.
//!
//! The app shows the user's own Open WebUI web interface; this plugin adds what a browser
//! page cannot do by itself on Android:
//!
//! * push notifications through Firebase Cloud Messaging (with the `oui-push` service),
//! * a screenshot of another app sent to the chat (MediaProjection),
//! * files shared to the app from other apps,
//! * speech for "Read aloud" and voice mode (Android text-to-speech),
//! * system bars that follow the page and keep it out from under them.
//!
//! The connection (server, push service, last page) lives here in Rust and is saved to the
//! app's config folder, so the next start opens the last page right away. The bundled start
//! page writes it, the injected bridge script on the server page reads it. Every command
//! not handled in Rust falls through to the Kotlin class
//! `io.github.muratop1gg.ouinative.OuiNativePlugin`.

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, State, Url, ipc::CapabilityBuilder, plugin::TauriPlugin};

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "io.github.muratop1gg.ouinative";
const FILE: &str = "connection.json";

/// Where the app is connected to.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    /// Open WebUI server, e.g. `https://ai.example.com`.
    pub server: Option<String>,
    /// The `oui-push` service, e.g. `https://ai.example.com/oui-push`. Empty: no push.
    pub push_url: Option<String>,
    /// Last page of the server the user was on, e.g. `/c/<chat id>`.
    #[serde(default)]
    pub last_path: Option<String>,
}

/// Plugin state, also read by the app (navigation guard, first page).
#[derive(Default)]
pub struct ConfigState(pub Mutex<Config>);

/// Server origins already allowed to call this plugin.
#[derive(Default)]
struct Granted(Mutex<HashSet<String>>);

fn server_url(config: &Config) -> Option<Url> {
    let url = Url::parse(config.server.as_deref()?).ok()?;
    matches!(url.scheme(), "https" | "http").then_some(url)
}

/// Origin (`scheme://host[:port]`) of the configured server, if any.
pub fn server_origin<R: Runtime, M: Manager<R>>(manager: &M) -> Option<String> {
    let state = manager.try_state::<ConfigState>()?;
    let config = state.0.lock().ok()?;
    Some(server_url(&config)?.origin().ascii_serialization())
}

/// The page to open at start: the last page of the saved server, if there is one.
pub fn start_url<R: Runtime, M: Manager<R>>(manager: &M) -> Option<Url> {
    let state = manager.try_state::<ConfigState>()?;
    let config = state.0.lock().ok()?;
    let server = server_url(&config)?;
    let path = config.last_path.as_deref().unwrap_or("/");
    server.join(path).ok().filter(|u| u.origin() == server.origin())
}

fn file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    Some(app.path().app_config_dir().ok()?.join(FILE))
}

fn save<R: Runtime>(app: &AppHandle<R>, config: &Config) -> Result<(), String> {
    let path = file(app).ok_or("no config folder")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_vec_pretty(config).map_err(|e| e.to_string())?;
    std::fs::write(path, json).map_err(|e| e.to_string())
}

/// Lets that server's pages (only them) call this plugin from the injected bridge script.
fn grant<R: Runtime>(app: &AppHandle<R>, server: &Url) -> Result<(), String> {
    let origin = server.origin().ascii_serialization();
    let granted = app.state::<Granted>();
    let mut granted = granted.0.lock().map_err(|e| e.to_string())?;
    if granted.contains(&origin) {
        return Ok(());
    }
    let id = format!("oui-server-{}", granted.len());
    app.add_capability(
        CapabilityBuilder::new(id)
            .remote(format!("{origin}/*"))
            .window("main")
            .permission("oui-native:default"),
    )
    .map_err(|e| e.to_string())?;
    granted.insert(origin);
    Ok(())
}

/// Saves where the app is connected (from the start page).
#[tauri::command]
fn set_config<R: Runtime>(
    app: AppHandle<R>,
    config: Config,
    state: State<'_, ConfigState>,
) -> Result<(), String> {
    let mut config = config;
    if config.server.is_some() {
        let url = server_url(&config)
            .ok_or("Адрес сервера должен начинаться с https:// или http://")?;
        grant(&app, &url)?;
    }
    let mut current = state.0.lock().map_err(|e| e.to_string())?;
    // Another server: its pages are different.
    if config.last_path.is_none() && current.server == config.server {
        config.last_path = current.last_path.clone();
    }
    save(&app, &config)?;
    *current = config;
    Ok(())
}

#[tauri::command]
fn get_config(state: State<'_, ConfigState>) -> Result<Config, String> {
    Ok(state.0.lock().map_err(|e| e.to_string())?.clone())
}

/// Remembers the page the user is on (from the bridge), to open it on the next start.
#[tauri::command]
fn set_last_path<R: Runtime>(
    app: AppHandle<R>,
    path: String,
    state: State<'_, ConfigState>,
) -> Result<(), String> {
    if !path.starts_with('/') || path.starts_with("//") || path.len() > 2048 {
        return Err("bad path".into());
    }
    let mut current = state.0.lock().map_err(|e| e.to_string())?;
    if current.last_path.as_deref() == Some(path.as_str()) {
        return Ok(());
    }
    current.last_path = Some(path);
    save(&app, &current)
}

/// Initializes the plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::<R>::new("oui-native")
        .invoke_handler(tauri::generate_handler![set_config, get_config, set_last_path])
        .setup(|app, api| {
            app.manage(Granted::default());
            let saved: Config = file(app)
                .and_then(|p| std::fs::read(p).ok())
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or_default();
            if let Some(url) = server_url(&saved) {
                grant(app, &url)?;
            }
            app.manage(ConfigState(Mutex::new(saved)));
            #[cfg(target_os = "android")]
            api.register_android_plugin(PLUGIN_IDENTIFIER, "OuiNativePlugin")?;
            #[cfg(not(target_os = "android"))]
            let _ = api;
            Ok(())
        })
        .build()
}
