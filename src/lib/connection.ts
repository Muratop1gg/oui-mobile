import { invoke, isTauri } from '@tauri-apps/api/core';
import { httpFetch, storage } from './platform.js';

/** What the app is connected to (kept in the Tauri store). */
export type Connection = {
	/** Open WebUI origin, e.g. `https://ai.example.com`. */
	server: string;
	/** `oui-push` service; empty string turns push off. */
	pushUrl: string;
};

const KEY = 'connection';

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

export async function loadConnection(): Promise<Connection | null> {
	return storage.get<Connection>(KEY);
}

export async function saveConnection(c: Connection | null): Promise<void> {
	await storage.set(KEY, c);
}

/** Checks that an Open WebUI server answers at `server`; returns its name. */
export async function checkServer(server: string, signal?: AbortSignal): Promise<string> {
	let res: Response;
	try {
		res = await httpFetch(`${server}/api/config`, {
			signal,
			headers: { Accept: 'application/json' }
		});
	} catch {
		throw new Error('Сервер не отвечает. Проверьте адрес и интернет.');
	}
	if (!res.ok) throw new Error(`Сервер ответил ошибкой ${res.status}`);
	const config = (await res.json().catch(() => null)) as { name?: string; version?: string } | null;
	if (!config || typeof config !== 'object' || !('version' in config || 'name' in config)) {
		throw new Error('По этому адресу не отвечает Open WebUI');
	}
	return config.name ?? 'Open WebUI';
}

/** Hands the connection to the native side and opens the server's web interface. */
export async function openServer(c: Connection): Promise<void> {
	if (isTauri()) {
		await invoke('plugin:oui-native|set_config', {
			config: { server: c.server, pushUrl: c.pushUrl || null }
		});
	}
	window.location.replace(`${c.server}/`);
}
