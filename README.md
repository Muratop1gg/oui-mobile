# OUI Mobile

Open-source Android app for your own [Open WebUI](https://openwebui.com) server (iOS later).

The app opens your server's own web interface, so it looks and works exactly like Open WebUI in
the browser, always in your server's version: chats, agents, voice mode, channels, notes,
automations, admin settings. On top of that it adds what a browser tab can't do on a phone:

- **Push notifications** through Firebase, sent by a small `oui-push` service next to Open WebUI
  (answer finished, chat failed, channel message, calendar alert, failed automation). Tapping one
  opens that chat.
- **Microphone and speaker** for voice mode and dictation, **camera and gallery** for attachments.
- **Screenshot to chat**: long press on the app icon → _Снимок в чат_, allow screen capture, go to
  the screen you want and tap _Снимок_ in the notification. The picture is attached to the message.
- **Share to chat** from any app (photos, files, text): _Share_ → _Отправить в чат_.
- _Сменить сервер_ in the same long-press menu.

> OUI Mobile is not affiliated with or maintained by the official Open WebUI team. It does not
> include Open WebUI code: it shows the web interface served by your own server.

## How it works

```
Phone (OUI Mobile)                         Your server (Docker)
┌──────────────────────────┐              ┌──────────────────────────────┐
│ start page: server addr  │──HTTPS──────▶│ Open WebUI (web UI + API)    │
│ WebView: Open WebUI UI   │              │   notification target ───┐   │
│  + bridge.js (injected)  │──/register──▶│ oui-push ◀───webhook─────┘   │
│ native plugin (Kotlin)   │◀────FCM──────│   └──▶ Firebase Cloud Msg    │
└──────────────────────────┘              └──────────────────────────────┘
```

- `src/` — the bundled start page (SvelteKit + shadcn-svelte): asks for the server, checks it,
  then opens it in the same window.
- `src-tauri/src/lib.rs` — the window; links to other sites open in the system browser.
- `src-tauri/src/bridge.js` — injected into the server's pages: registers push after sign-in,
  opens tapped notifications, attaches shared files and screenshots.
- `src-tauri/plugins/oui-native` — Tauri plugin: Firebase (configured at runtime, no
  `google-services.json` in the APK), notifications, screen capture, share target, permissions.
  Only pages of the server you connected to may call it.
- `server/oui-push` — the push service (Node, no dependencies).
- `server/tts-router` — optional: picks a Chatterbox voice by language for read-aloud.

## Push setup

Push needs a free Firebase project (the same thing every Android app uses for notifications)
and the `oui-push` container next to Open WebUI. Keep the two key files private: don't commit
them and don't send them to anyone.

1. **Firebase project.** In the [Firebase console](https://console.firebase.google.com) create a
   project (Analytics not needed). Add an **Android app** with the package name
   `io.github.muratop1gg.ouimobile`; for the debug APK from CI add a second one,
   `io.github.muratop1gg.ouimobile.debug`. Download **google-services.json** (after adding the
   last app, it lists both).
2. **Service account key.** Project settings → _Service accounts_ → _Generate new private key_.
   Save it as **service-account.json**.
3. **Run oui-push.** Put both files into a folder, e.g. `oui-push/config/`, next to your
   Open WebUI `docker-compose.yml`, and add the service from
   [`server/oui-push/docker-compose.example.yml`](server/oui-push/docker-compose.example.yml):
   `OPENWEBUI_URL` is how the container reaches Open WebUI (`http://open-webui:8080` on the same
   Docker network), `PUBLIC_URL` is its public address.
4. **Reverse proxy.** Forward `https://<your domain>/oui-push/` to the container's port 8787,
   for example:

   ```nginx
   location /oui-push/ {
       proxy_pass http://oui-push:8787;
   }
   ```

   ```caddy
   handle /oui-push/* {
       reverse_proxy oui-push:8787
   }
   ```

   Check: `https://<your domain>/oui-push/health` answers `{"ok":true}`. Another address works
   too; then enter it in the app under _Настроить уведомления_.

5. **Open WebUI.** Admin Panel → Settings → General → turn on **User Webhooks**
   (`ENABLE_USER_WEBHOOKS`). Non-admin users also need the _Webhooks_ permission
   (Admin Panel → Users → Groups / default permissions).
6. Open the app and sign in. It asks for the notification permission, registers the phone and
   creates the notification target _oui-mobile_ in your Open WebUI settings (Settings →
   Notifications). The _Test_ button there sends a test push.

Open WebUI only sends webhooks to public addresses. If your server can't reach its own domain
from inside the home network (no NAT loopback), set `ENABLE_LOCAL_WEB_FETCH=true` in Open WebUI
and `PUBLIC_URL=http://oui-push:8787` in oui-push.

### oui-push API

| Method and path       | What                                                                          |
| --------------------- | ----------------------------------------------------------------------------- |
| `GET /config`         | public Firebase settings for the app (from `google-services.json`)            |
| `POST /register`      | `Authorization: Bearer <Open WebUI token>`, `{token}` → `{hookPath, hookUrl}` |
| `POST /unregister`    | same auth, `{token}`                                                          |
| `POST /hook/<secret>` | Open WebUI webhook → FCM to all phones of that user                           |
| `GET /health`         | `{"ok":true}`                                                                 |

Environment: `OPENWEBUI_URL`, `PUBLIC_URL`, `CONFIG_DIR` (`/config`), `DATA_DIR` (`/data`),
`PORT` (8787), `BASE_PATH` (`/oui-push`, stripped from requests if present).

## Expressive voices (optional)

Android WebView has no speech synthesis of its own, so read-aloud and voice mode sound best with a
server TTS engine. For lively voices that run on your own GPU, use
[Chatterbox](https://github.com/resemble-ai/chatterbox) through
[chatterbox-tts-api](https://github.com/travisvn/chatterbox-tts-api), plus `server/tts-router`:

```
Open WebUI ──/v1/audio/speech──▶ tts-router ──▶ Chatterbox (GPU)
            picks a voice by the language of the text (Cyrillic → ru, Latin → en)
            and the voice/expressiveness the user chose through the tool
```

Chatterbox speaks the language stored with the voice, so the router is what makes Russian replies
sound Russian and English replies English.

1. Add the services from [`server/tts-router/docker-compose.example.yml`](server/tts-router/docker-compose.example.yml)
   to your compose (needs an NVIDIA GPU and the NVIDIA Container Toolkit), then
   `docker compose up -d --build chatterbox tts-router`. The first start downloads the model.
2. Upload voices, 10–30 s of clean speech each (wav/mp3/flac/m4a/ogg, up to 10 MB). Each voice has
   one language; upload as many per language as you like:
   ```sh
   curl -X POST http://127.0.0.1:4123/voices -F "voice_file=@anna.wav"  -F "voice_name=anna"  -F "language=ru"
   curl -X POST http://127.0.0.1:4123/voices -F "voice_file=@boris.wav" -F "voice_name=boris" -F "language=ru"
   curl -X POST http://127.0.0.1:4123/voices -F "voice_file=@emma.wav"  -F "voice_name=emma"  -F "language=en"
   curl http://127.0.0.1:4123/voices                                  # list
   curl -X DELETE http://127.0.0.1:4123/voices/boris                  # delete
   ```
3. Open WebUI → Admin Panel → Settings → Audio → Text-to-Speech: engine **OpenAI**, API base URL
   `http://tts-router:4124/v1`, API key `none`, model `tts-1`, voice **auto**. Speech-to-text:
   leave the language empty so Whisper detects it.
4. To let the model switch voices on request ("говори голосом Бориса", "поживее"), add
   [`server/tts-router/openwebui-tool.py`](server/tts-router/openwebui-tool.py) under
   Workspace → Tools and enable it for the model. It can list voices, pick a voice per language and
   set expressiveness (0.3 calm … 0.8 lively … 1.5 dramatic).
5. Choices are global unless Open WebUI forwards the user: set `ENABLE_FORWARD_USER_INFO_HEADERS=true`
   in Open WebUI for a voice per user. That header also goes to your model connections.

Open WebUI caches audio by text, so a sentence it has already read keeps its old voice. Keep
ports 4123/4124 off the internet: tts-router has no sign-in.

tts-router environment: `UPSTREAM_URL` (`http://chatterbox:4123`), `DEFAULT_VOICES`
(`ru:anna,en:emma`), `CYRILLIC_LANGUAGE` (`ru`), `LATIN_LANGUAGE` (`en`), `USER_HEADER`
(`X-OpenWebUI-User-Id`), `DATA_DIR` (`/data`), `PORT` (4124).

## Server requirements

- Open WebUI reachable over HTTPS on your domain, with WebSockets passed through by the reverse
  proxy (`/ws/socket.io`).
- Sign-in with SSO (OAuth/OIDC) happens inside the app: pages of the identity provider stay in
  the app from `/oauth/<provider>/login` until the server shows a page again.

## Development

```sh
npm install
npm run dev            # start page in a browser
npm run check && npm run lint
cd server/oui-push && npm test
```

### Android

Needs Android Studio (SDK + NDK) and the Rust Android targets, see
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/#android).

```sh
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
npx tauri android init   # once, creates src-tauri/gen/android
npx tauri android dev    # run on a device or emulator
npx tauri android build --apk
```

CI runs only on demand: Actions → _Android APK_ → _Run workflow_ builds a debug APK (artifact);
Actions → _oui-push_ → _Run workflow_ tests and publishes the image `ghcr.io/muratop1gg/oui-push`.

## License

MIT. Open WebUI itself is under its own license; this project does not include its code.
