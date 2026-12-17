# OUI Mobile

Open-source mobile client for [Open WebUI](https://openwebui.com). Android first, iOS later.

The app is only a client: models and agents keep running on your Open WebUI server, and
agents reach your PC through Open Terminal. On first launch you enter your server's domain
and sign in.

> OUI Mobile is not affiliated with or maintained by the official Open WebUI team.

## Status

| Area                                                 | State   |
| ---------------------------------------------------- | ------- |
| Server address + email/password sign-in              | done    |
| Chat list, chat with streaming replies, model picker | done    |
| Sign-in via Open WebUI native sessions (PKCE)        | planned |
| Agents: tool calls, approvals, `ask_user`            | planned |
| Push notifications (UnifiedPush)                     | planned |
| Automations (scheduled tasks)                        | planned |

## Stack

- [Tauri 2](https://v2.tauri.app) for the Android/iOS shell
- SvelteKit (SPA, `adapter-static`) + TypeScript
- Tailwind CSS 4 + [shadcn-svelte](https://shadcn-svelte.com) (neutral theme)
- `socket.io-client` for streaming, Tauri HTTP plugin for REST (no CORS setup needed on the server)

## Development

```sh
npm install
npm run dev            # in a browser (the server must allow CORS for http://localhost:1420)
npm run check          # type check
npx tauri dev          # desktop window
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

CI builds a debug APK on every push to `main` (Actions → _Android APK_ → artifacts).

## Server requirements

- Open WebUI reachable over HTTPS on your domain, with WebSockets passed through by the reverse proxy (`/ws/socket.io`).
- For notifications later: `ENABLE_USER_WEBHOOKS`. For scheduled tasks: `ENABLE_AUTOMATIONS`.

## Project layout

```
src/lib/api/        REST client, Socket.IO, response types
src/lib/session.svelte.ts   server, signed-in user, live socket
src/lib/components/ui/      shadcn-svelte components (generated, edit freely)
src/routes/         connect → login → chats → chat/[id]
src-tauri/          Tauri shell and plugins (http, store, opener)
```

## License

MIT. Open WebUI itself is under its own license; this project does not include its code.
