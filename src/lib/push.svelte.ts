import {
	addPluginListener,
	checkPermissions,
	invoke,
	isTauri,
	requestPermissions
} from '@tauri-apps/api/core';
import { goto } from '$app/navigation';
import { ApiError, type OpenWebUIClient } from '#lib/api/client.js';
import type { NotificationTarget, NotificationTargetForm } from '#lib/api/types.js';
import { isOutputMessage, messageText } from '#lib/chat.js';
import { storage } from '#lib/platform.js';
import { session } from '#lib/session.svelte.js';

/*
 * Push notifications without Firebase. The phone's UnifiedPush distributor (e.g. the
 * ntfy app) gives us an address, and we save it on the Open WebUI server as one of the
 * user's notification webhooks. The server then posts events to that address, and the
 * Kotlin plugin (src-tauri/plugins/unified-push) shows them, also when the app is closed.
 */

const PLUGIN = 'unified-push';
const STORAGE_KEY = 'push';

export const pushEvents = [
	{ event: 'chat.response_completed', label: 'Ответ готов' },
	{ event: 'chat.response_failed', label: 'Ошибка в чате' },
	{ event: 'automation.run_failed', label: 'Ошибка задачи по расписанию' },
	{ event: 'calendar.alert_triggered', label: 'Напоминания календаря' },
	{ event: 'channel.message_posted', label: 'Сообщения в каналах' }
];
const defaultEvents = pushEvents.map((e) => e.event).filter((e) => e !== 'channel.message_posted');

interface PluginState {
	distributors: { id: string; name: string }[];
	distributor: string | null;
	endpoint: string | null;
	/** Why the last registration failed, e.g. NETWORK. */
	error: string | null;
}

interface OpenedNotification {
	action: string | null;
	chatId: string | null;
	/** Start of the reply, cut to 200 characters. */
	message: string | null;
	receivedAt: number;
}

/** The webhook this installation created, and for whom. */
interface Saved {
	server: string;
	userId: string;
	/** null until the distributor has given us an address. */
	targetId: string | null;
	endpoint: string | null;
}

class Push {
	readonly supported = isTauri() && /android/i.test(navigator.userAgent);
	device = $state<PluginState | null>(null);
	/** Turned on by the user; `target` follows once the server knows the address. */
	enabled = $state(false);
	target = $state<NotificationTarget | null>(null);
	error = $state<string | null>(null);

	#listening = false;
	#queue: Promise<unknown> = Promise.resolve();

	constructor() {
		if (this.supported) session.onSignOut((client) => void this.disable(client).catch(() => {}));
	}

	/** Called once the user is known. */
	async start() {
		if (!this.supported) return;
		try {
			if (!this.#listening) {
				this.#listening = true;
				await addPluginListener(PLUGIN, 'state', () => void this.sync());
				await addPluginListener(PLUGIN, 'opened', () => void this.#openTapped());
			}
			await this.#openTapped();
			await this.refresh();
			// The connector asks to register again on every start: the address may have changed.
			const distributor = this.device?.distributor ?? this.device?.distributors[0]?.id;
			if (this.enabled && distributor) await this.#register(distributor);
			await this.sync();
		} catch (err) {
			this.error = err instanceof Error ? err.message : String(err);
		}
	}

	async refresh() {
		this.device = await invoke<PluginState>(`plugin:${PLUGIN}|get_state`);
		this.enabled = (await this.#saved()) !== null;
	}

	/** Returns false when the user does not allow notifications. */
	async enable(distributor: string): Promise<boolean> {
		if (!session.user || !session.serverUrl) return false;
		let { notifications } = await checkPermissions<{ notifications: string }>(PLUGIN);
		if (notifications !== 'granted')
			({ notifications } = await requestPermissions<{ notifications: string }>(PLUGIN));
		if (notifications !== 'granted') return false;

		if (!(await this.#saved()))
			await storage.set<Saved>(STORAGE_KEY, {
				server: session.serverUrl,
				userId: session.user.id,
				targetId: null,
				endpoint: null
			});
		this.enabled = true;
		// The address arrives later with the "state" event.
		await this.#register(distributor);
		await this.sync();
		return true;
	}

	disable(client: OpenWebUIClient | null = session.client) {
		return this.#enqueue(async () => {
			const saved = await storage.get<Saved>(STORAGE_KEY);
			await storage.set(STORAGE_KEY, null);
			this.enabled = false;
			this.target = null;
			this.error = null;
			// Stop the pushes on the phone first: that works without the server too.
			await invoke(`plugin:${PLUGIN}|unregister`);
			this.device = await invoke<PluginState>(`plugin:${PLUGIN}|get_state`);
			if (saved?.targetId && client?.baseUrl === saved.server)
				await client.deleteNotificationTarget(saved.targetId).catch((err) => {
					if (!(err instanceof ApiError && err.status === 404)) throw err;
				});
		});
	}

	async update(form: Pick<NotificationTargetForm, 'events' | 'delivery'>) {
		if (!session.client || !this.target) return;
		this.target = await session.client.updateNotificationTarget(this.target.id, form);
	}

	/** Makes the server's webhook match the address the distributor gave us. */
	sync() {
		return this.#enqueue(async () => {
			const client = session.client;
			if (!client || !session.user) return;
			this.error = null;
			try {
				await this.refresh();
				const saved = await this.#saved();
				const endpoint = this.device?.endpoint;
				if (!saved || !endpoint) return;

				if (!saved.targetId) {
					this.target = await client.createNotificationTarget({
						id: `oui-mobile-${crypto.randomUUID().slice(0, 8)}`,
						type: 'webhook',
						enabled: true,
						events: defaultEvents,
						delivery: 'away',
						config: { url: endpoint }
					});
					await storage.set<Saved>(STORAGE_KEY, { ...saved, targetId: this.target.id, endpoint });
					return;
				}

				const targets = await client.getNotificationTargets();
				const target = targets.find((t) => t.id === saved.targetId);
				if (!target) {
					// Removed on the server, e.g. in the web settings: that means "off".
					await storage.set(STORAGE_KEY, null);
					this.enabled = false;
					this.target = null;
					return;
				}
				this.target =
					endpoint === saved.endpoint
						? target
						: await client.updateNotificationTarget(target.id, { config: { url: endpoint } });
				await storage.set<Saved>(STORAGE_KEY, { ...saved, endpoint });
			} catch (err) {
				this.error = err instanceof Error ? err.message : String(err);
			}
		});
	}

	async #register(distributor: string) {
		await invoke(`plugin:${PLUGIN}|register`, { distributor });
	}

	/** Saved data, if it belongs to the current server and user. */
	async #saved(): Promise<Saved | null> {
		const saved = await storage.get<Saved>(STORAGE_KEY);
		if (!saved || saved.server !== session.serverUrl || saved.userId !== session.user?.id)
			return null;
		return saved;
	}

	/** Runs jobs one by one, so that two events never create two webhooks. */
	#enqueue<T>(job: () => Promise<T>): Promise<T> {
		const run = this.#queue.then(job);
		this.#queue = run.catch(() => {});
		return run;
	}

	async #openTapped() {
		const { notification } = await invoke<{ notification: OpenedNotification | null }>(
			`plugin:${PLUGIN}|take_opened_notification`
		);
		if (!notification) return;
		if (notification.chatId) {
			await goto(`/chat/${encodeURIComponent(notification.chatId)}`);
		} else if (notification.action === 'automation.run_failed') {
			await goto('/automations');
		} else if (notification.action === 'chat' && notification.message) {
			const id = await findChatByReply(notification.message).catch(() => null);
			await goto(id ? `/chat/${id}` : '/chats');
		}
	}
}

/**
 * Push services cut messages at 4 KB, and Open WebUI puts the chat link after the
 * reply, so long replies arrive without it. Look for the reply in the latest chats.
 */
async function findChatByReply(start: string): Promise<string | null> {
	const client = session.client;
	if (!client) return null;
	const recent = (await client.getChats()).slice(0, 10);
	for (const { id } of recent) {
		const chat = await client.getChat(id);
		const found = Object.values(chat.chat.history?.messages ?? {}).some((m) => {
			if (m.role !== 'assistant') return false;
			const text = m.content || (m.output ?? []).filter(isOutputMessage).map(messageText).join('');
			return text.trim().startsWith(start.trim());
		});
		if (found) return id;
	}
	return null;
}

export const push = new Push();
