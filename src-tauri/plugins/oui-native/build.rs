const COMMANDS: &[&str] = &[
    // Rust (src/lib.rs)
    "set_config",
    "get_config",
    "set_last_path",
    // Kotlin (android/src/main/java/.../OuiNativePlugin.kt)
    "init_push",
    "take_opened_notification",
    "take_shared_files",
    "capture_screen",
    "page_ready",
    "set_bars",
    "tts_voices",
    "tts_speak",
    "tts_stop",
    "tts_poll",
    "check_permissions",
    "request_permissions",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
