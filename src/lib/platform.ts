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

/** Small persistent key/value storage (Tauri store in the app, localStorage in the browser). */
export const storage = {
	async get<T>(key: string): Promise<T | null> {
		if (isTauri()) {
			const { load } = await import('@tauri-apps/plugin-store');
			const store = await load('settings.json');
			return ((await store.get<T>(key)) ?? null) as T | null;
		}
		const raw = localStorage.getItem(key);
		return raw ? (JSON.parse(raw) as T) : null;
	},
	async set<T>(key: string, value: T | null): Promise<void> {
		if (isTauri()) {
			const { load } = await import('@tauri-apps/plugin-store');
			const store = await load('settings.json');
			if (value === null) await store.delete(key);
			else await store.set(key, value);
			await store.save();
			return;
		}
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, JSON.stringify(value));
	}
};
