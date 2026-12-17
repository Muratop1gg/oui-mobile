//! Tauri 2 plugin that wraps the [UnifiedPush Android connector](https://github.com/unifiedpush/UnifiedPush-Android).
//!
//! All functionality lives on the Android side (`android/src/main/java`), in the
//! `io.github.muratop1gg.unifiedpush.UnifiedPushPlugin` Kotlin class: the Rust side only
//! registers the plugin and declares its commands (see `build.rs` and `permissions/default.toml`),
//! so JS calls to `plugin:unified-push|*` fall through to the Kotlin implementation.
//!
//! On Android, add the plugin to the app builder:
//!
//! ```rust,ignore
//! tauri::Builder::default()
//!   .plugin(tauri_plugin_unified_push::init())
//! ```

use tauri::{Runtime, plugin::TauriPlugin};

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "io.github.muratop1gg.unifiedpush";

/// Initializes the plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::<R>::new("unified-push")
        .setup(|_app, api| {
            #[cfg(target_os = "android")]
            {
                api.register_android_plugin(PLUGIN_IDENTIFIER, "UnifiedPushPlugin")?;
            }
            #[cfg(not(target_os = "android"))]
            {
                // The Android plugin is the only implementation; keep the binding used on
                // Android from being reported as unused on other platforms.
                let _ = api;
            }
            Ok(())
        })
        .build()
}
