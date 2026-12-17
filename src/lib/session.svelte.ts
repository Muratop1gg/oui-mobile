import type { Socket } from 'socket.io-client';
import { OpenWebUIClient } from '#lib/api/client.js';
import { connectSocket } from '#lib/api/socket.js';
import type { ChatEvent, ServerConfig, SessionUser } from '#lib/api/types.js';
import { storage } from '#lib/platform.js';

const SERVER_KEY = 'server';
const TOKEN_KEY = 'token';

type Listener = (e: ChatEvent) => void;

/** App-wide connection state: which server, who is signed in, and the live socket. */
class Session {
	serverUrl = $state<string | null>(null);
	serverName = $state<string>('Open WebUI');
	user = $state<SessionUser | null>(null);
	connected = $state(false);
	/** Server features visible to the signed-in user (tool permissions, machines, ...). */
	features = $state<NonNullable<ServerConfig['features']>>({});
	ready = $state(false);

	client = $derived(this.serverUrl ? new OpenWebUIClient(this.serverUrl, this.user?.token) : null);

	#socket: Socket | null = null;
	#listeners = new Set<Listener>();

	/** Restores the saved server and token on app start. */
	async restore() {
		this.serverUrl = await storage.get<string>(SERVER_KEY);
		const token = await storage.get<string>(TOKEN_KEY);
		if (this.serverUrl && token) {
			try {
				const user = await new OpenWebUIClient(this.serverUrl, token).getSessionUser();
				this.#setUser({ ...user, token });
			} catch {
				await storage.set(TOKEN_KEY, null);
			}
		}
		this.ready = true;
	}

	async setServer(url: string, name?: string) {
		this.signOut();
		this.serverUrl = url;
		this.serverName = name || 'Open WebUI';
		await storage.set(SERVER_KEY, url);
	}

	async signIn(email: string, password: string) {
		if (!this.serverUrl) throw new Error('No server selected');
		const user = await new OpenWebUIClient(this.serverUrl).signIn(email, password);
		await storage.set(TOKEN_KEY, user.token);
		this.#setUser(user);
	}

	signOut() {
		this.#socket?.disconnect();
		this.#socket = null;
		this.connected = false;
		this.user = null;
		this.features = {};
		void storage.set(TOKEN_KEY, null);
	}

	/** Socket.IO session id; the server streams replies for this id. */
	get socketId(): string | null {
		return this.#socket?.id ?? null;
	}

	onEvent(listener: Listener) {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	/** Joins a chat room so replies started on another device (e.g. the PC) stream here too. */
	joinChat(chatId: string) {
		this.#socket?.emit('events:chat', { chat_id: chatId, data: { type: 'join' } });
	}

	#setUser(user: SessionUser) {
		this.user = user;
		if (!this.serverUrl) return;
		void new OpenWebUIClient(this.serverUrl, user.token)
			.getConfig()
			.then((config) => {
				this.features = config?.features ?? {};
				if (config?.name) this.serverName = config.name;
			})
			.catch(() => {});
		this.#socket?.disconnect();
		this.#socket = connectSocket(this.serverUrl, user.token, (e) => {
			for (const l of this.#listeners) l(e);
		});
		this.#socket.on('connect', () => (this.connected = true));
		this.#socket.on('disconnect', () => (this.connected = false));
	}
}

export const session = new Session();
