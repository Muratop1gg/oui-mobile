import { invoke, isTauri } from '@tauri-apps/api/core';
import { httpFetch } from './platform.js';

/** What the app is connected to (kept by the native plugin, see oui-native). */
export type Connection = {
	/** Open WebUI origin, e.g. `https://ai.example.com`. */
	server: string;
	/** `oui-push` service. */
	pushUrl: string;
};

const DEV_KEY = 'oui-mobile:connection';

/** `ai.example.com/` -> `https://ai.example.com`. */
export function normalizeServerUrl(input: string): string {
	let url = input.trim();
	if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
	return new URL(url).origin;
}

/** Push service address: by default `/oui-push` on the same domain (reverse proxy). */
export function defaultPushUrl(server: string): string {
	return `${server}/oui-push`;
}

export function normalizePushUrl(input: string): string {
	const url = input.trim();
	if (!url) return '';
	const full = /^https?:\/\//i.test(url) ? url : `https://${url}`;
	return new URL(full).toString().replace(/\/+$/, '');
}

type Saved = { server?: string | null; pushUrl?: string | null; lastPath?: string | null };

export async function loadConnection(): Promise<(Connection & { lastPath: string }) | null> {
	const saved: Saved | null = isTauri()
		? await invoke<Saved>('plugin:oui-native|get_config')
		: JSON.parse(localStorage.getItem(DEV_KEY) ?? 'null');
	if (!saved?.server) return null;
	return {
		server: saved.server,
		pushUrl: saved.pushUrl ?? defaultPushUrl(saved.server),
		lastPath: saved.lastPath ?? '/'
	};
}

/** Checks that an Open WebUI server answers at `server`; returns its name. */
export async function checkServer(server: string, timeoutMs = 10000): Promise<string> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	let res: Response;
	try {
		res = await httpFetch(`${server}/api/config`, {
			signal: controller.signal,
			headers: { Accept: 'application/json' }
		});
	} catch {
		throw new Error('Сервер не отвечает. Проверьте адрес и интернет.');
	} finally {
		clearTimeout(timer);
	}
	if (!res.ok) throw new Error(`Сервер ответил ошибкой ${res.status}`);
	const config = (await res.json().catch(() => null)) as { name?: string; version?: string } | null;
	if (!config || typeof config !== 'object' || !('version' in config || 'name' in config)) {
		throw new Error('По этому адресу не отвечает Open WebUI');
	}
	return config.name ?? 'Open WebUI';
}

/** Saves the connection natively and opens the server's web interface. */
export async function openServer(c: Connection, path = '/'): Promise<void> {
	if (isTauri()) {
		await invoke('plugin:oui-native|set_config', {
			config: { server: c.server, pushUrl: c.pushUrl || null }
		});
	} else {
		localStorage.setItem(DEV_KEY, JSON.stringify(c));
	}
	window.location.replace(new URL(path, c.server).toString());
}
