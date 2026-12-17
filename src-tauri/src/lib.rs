#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // REST calls go through Rust so they are not blocked by CORS on the user's server.
        .plugin(tauri_plugin_http::init())
        // Server list and session tokens.
        .plugin(tauri_plugin_store::Builder::default().build())
        // Opens the browser for the native-session sign-in.
        .plugin(tauri_plugin_opener::init())
        // Push notifications on Android, without Firebase.
        .plugin(tauri_plugin_unified_push::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
