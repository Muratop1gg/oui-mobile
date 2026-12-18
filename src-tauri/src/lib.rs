//! OUI Mobile: a native shell around the user's own Open WebUI server.
//!
//! The first screen (bundled SvelteKit page) asks for the server address. After that the
//! main webview shows the server's own web interface, so the app always looks and works
//! like Open WebUI in the browser, in the server's version. Native extras (push, screen
//! capture, shared files) come from the `oui-native` plugin through `bridge.js`, which is
//! injected into every page.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

/// Script injected into every page; only acts on the user's server (see the file).
const BRIDGE: &str = include_str!("bridge.js");

/// True for the bundled start page (production and `tauri dev`).
fn is_app_page(url: &Url) -> bool {
    url.scheme() == "tauri"
        || url.host_str() == Some("tauri.localhost")
        || (cfg!(debug_assertions)
            && matches!(url.host_str(), Some("localhost") | Some("127.0.0.1")))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Checks the server address from the start page without CORS.
        .plugin(tauri_plugin_http::init())
        // Links that leave the server open in the system browser.
        .plugin(tauri_plugin_opener::init())
        // Push (Firebase), screen capture, shared files, permissions.
        .plugin(tauri_plugin_oui_native::init())
        .setup(move |app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            let handle = app.handle().clone();
            let sign_in = Arc::new(AtomicBool::new(false));
            // A saved server opens right away on its last page; the bridge shows a small
            // "connecting" mark until it answers. Otherwise the start page asks for it.
            let first = tauri_plugin_oui_native::start_url(app)
                .map(WebviewUrl::External)
                .unwrap_or_default();
            WebviewWindowBuilder::new(app, "main", first)
                .title("OUI Mobile")
                .initialization_script(BRIDGE)
                .on_navigation(move |url| {
                    if !matches!(url.scheme(), "http" | "https") || is_app_page(url) {
                        return true;
                    }
                    let server = tauri_plugin_oui_native::server_origin(&handle);
                    if server.as_deref() == Some(&url.origin().ascii_serialization()) {
                        // Open WebUI's SSO sign-in starts at /oauth/<provider>/login and comes
                        // back to /oauth/<provider>/callback: keep the provider's pages in
                        // the app until the server shows another page.
                        sign_in.store(url.path().starts_with("/oauth/"), Ordering::Relaxed);
                        return true;
                    }
                    if sign_in.load(Ordering::Relaxed) {
                        return true;
                    }
                    // Anything else (docs, sources, links in answers) opens in the browser.
                    let _ = handle.opener().open_url(url.as_str(), None::<&str>);
                    false
                })
                .build()?;

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
