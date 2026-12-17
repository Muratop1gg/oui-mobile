import { isTauri } from '@tauri-apps/api/core';

/**
 * `fetch` that works against any Open WebUI domain.
 *
 * Inside the Tauri app requests go through the Rust HTTP plugin, so the user's
 * server does not need CORS headers for the app's origin. In a plain browser
 * (`npm run dev`) we fall back to `window.fetch`.
 */
export async function httpFetch(input: string, init?: RequestInit): Promise<Response> {
	if (isTauri()) {
		const { fetch } = await import('@tauri-apps/plugin-http');
		return fetch(input, init);
	}
	return fetch(input, init);
}
