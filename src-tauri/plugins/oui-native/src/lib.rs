//! Native extras for OUI Mobile.
//!
//! The app shows the user's own Open WebUI web interface; this plugin adds what a browser
//! page cannot do by itself on Android:
//!
//! * push notifications through Firebase Cloud Messaging (with the `oui-push` service),
//! * a screenshot of another app sent to the chat (MediaProjection),
//! * files shared to the app from other apps,
//! * media settings of the WebView (voice mode needs autoplay).
//!
//! `set_config`/`get_config` live here in Rust: the bundled start page writes the server and
//! push-service addresses, the injected bridge script on the server page reads them. Every
//! other command is not handled in Rust and falls through to the Kotlin class
//! `io.github.muratop1gg.ouinative.OuiNativePlugin`.

use std::collections::HashSet;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, State, ipc::CapabilityBuilder, plugin::TauriPlugin};

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "io.github.muratop1gg.ouinative";

/// Where the app is connected to.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    /// Open WebUI server, e.g. `https://ai.example.com`.
    pub server: Option<String>,
    /// The `oui-push` service, e.g. `https://ai.example.com/oui-push`. Empty: no push.
    pub push_url: Option<String>,
}

/// Plugin state, also read by the app (navigation guard).
#[derive(Default)]
pub struct ConfigState(pub Mutex<Config>);

/// Server origins already allowed to call this plugin.
#[derive(Default)]
struct Granted(Mutex<HashSet<String>>);

/// Origin (`scheme://host[:port]`) of the configured server, if any.
pub fn server_origin<R: Runtime, M: Manager<R>>(manager: &M) -> Option<String> {
    let state = manager.try_state::<ConfigState>()?;
    let server = state.0.lock().ok()?.server.clone()?;
    let url = tauri::Url::parse(&server).ok()?;
    Some(url.origin().ascii_serialization())
}

/// Saves where the app is connected and lets that server's pages (only them) call this
/// plugin from the injected bridge script.
#[tauri::command]
fn set_config<R: Runtime>(
    app: AppHandle<R>,
    config: Config,
    state: State<'_, ConfigState>,
    granted: State<'_, Granted>,
) -> Result<(), String> {
    if let Some(server) = &config.server {
        let url = tauri::Url::parse(server).map_err(|e| e.to_string())?;
        if !matches!(url.scheme(), "https" | "http") {
            return Err("Адрес сервера должен начинаться с https:// или http://".into());
        }
        let origin = url.origin().ascii_serialization();
        let mut granted = granted.0.lock().map_err(|e| e.to_string())?;
        if !granted.contains(&origin) {
            let id = format!("oui-server-{}", granted.len());
            app.add_capability(
                CapabilityBuilder::new(id)
                    .remote(format!("{origin}/*"))
                    .window("main")
                    .permission("oui-native:default"),
            )
            .map_err(|e| e.to_string())?;
            granted.insert(origin);
        }
    }
    *state.0.lock().map_err(|e| e.to_string())? = config;
    Ok(())
}

#[tauri::command]
fn get_config(state: State<'_, ConfigState>) -> Result<Config, String> {
    Ok(state.0.lock().map_err(|e| e.to_string())?.clone())
}

/// Initializes the plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::<R>::new("oui-native")
        .invoke_handler(tauri::generate_handler![set_config, get_config])
        .setup(|app, api| {
            app.manage(ConfigState::default());
            app.manage(Granted::default());
            #[cfg(target_os = "android")]
            api.register_android_plugin(PLUGIN_IDENTIFIER, "OuiNativePlugin")?;
            #[cfg(not(target_os = "android"))]
            let _ = api;
            Ok(())
        })
        .build()
}
