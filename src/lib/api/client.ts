import { httpFetch } from '#lib/platform.js';
import type {
	Chat,
	ChatListItem,
	Machine,
	Model,
	ResolveToolCall,
	ServerConfig,
	SessionUser,
	ToolApprovalMode
} from './types';

export class ApiError extends Error {
	constructor(
		public status: number,
		message: string
	) {
		super(message);
	}
}

/** Turns "ai.example.com" or "https://ai.example.com/" into "https://ai.example.com". */
export function normalizeServerUrl(input: string): string {
	let url = input.trim();
	if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
	return new URL(url).origin;
}

/**
 * Thin REST client for an Open WebUI server.
 * Endpoints: https://docs.openwebui.com/reference/api/
 */
export class OpenWebUIClient {
	constructor(
		public baseUrl: string,
		public token: string | null = null
	) {}

	private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
		const headers = new Headers(init.headers);
		headers.set('Accept', 'application/json');
		if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
		if (this.token) headers.set('Authorization', `Bearer ${this.token}`);

		const res = await httpFetch(`${this.baseUrl}${path}`, { ...init, headers });
		if (!res.ok) {
			let detail = res.statusText;
			try {
				const body = await res.json();
				detail = body?.detail ?? body?.message ?? detail;
			} catch {
				/* body is not JSON */
			}
			throw new ApiError(res.status, typeof detail === 'string' ? detail : JSON.stringify(detail));
		}
		const text = await res.text();
		return (text ? JSON.parse(text) : null) as T;
	}

	/** Public endpoint; with a token it also lists the server's enabled features. */
	getConfig() {
		return this.request<ServerConfig>('/api/config');
	}

	signIn(email: string, password: string) {
		return this.request<SessionUser>('/api/v1/auths/signin', {
			method: 'POST',
			body: JSON.stringify({ email, password })
		});
	}

	getSessionUser() {
		return this.request<SessionUser>('/api/v1/auths/');
	}

	async getModels(): Promise<Model[]> {
		const res = await this.request<{ data: Model[] }>('/api/models');
		return res?.data ?? [];
	}

	/** Open Terminal machines the agent can use (empty when the feature is off). */
	async getMachines(): Promise<Machine[]> {
		return (await this.request<Machine[]>('/api/v1/machines/')) ?? [];
	}

	/**
	 * Approves, rejects or answers a tool call that waits for the user.
	 * The server then continues the reply and streams it over Socket.IO.
	 */
	resolveToolCall(chatId: string, messageId: string, body: ResolveToolCall) {
		return this.request<{ status: boolean; run_ids?: string[] }>(
			`/api/v1/chats/${chatId}/messages/${messageId}/resolve`,
			{ method: 'POST', body: JSON.stringify(body) }
		);
	}

	getChats(page = 1) {
		return this.request<ChatListItem[]>(`/api/v1/chats/?page=${page}`);
	}

	getChat(id: string) {
		return this.request<Chat>(`/api/v1/chats/${id}`);
	}

	deleteChat(id: string) {
		return this.request<boolean>(`/api/v1/chats/${id}`, { method: 'DELETE' });
	}

	/**
	 * Sends a user message the way the web client does, so the server stores both
	 * messages in the chat history and generates the reply in the background.
	 * The reply streams over Socket.IO (see socket.ts).
	 * Docs: https://docs.openwebui.com/reference/api/chats
	 */
	sendMessage(opts: {
		model: string;
		chatId: string | null;
		parentId: string | null;
		userMessageId: string;
		assistantMessageId: string;
		content: string;
		sessionId: string;
		/** Open Terminal machine for the agent's commands and files. */
		machineId?: string | null;
		/** "ask" pauses before each tool call until the user approves it. */
		toolApprovalMode?: ToolApprovalMode;
	}) {
		return this.request<{ status: boolean; run_ids?: string[]; chat_id?: string }>(
			'/api/chat/completions',
			{
				method: 'POST',
				body: JSON.stringify({
					model: opts.model,
					stream: true,
					...(opts.chatId ? { chat_id: opts.chatId } : {}),
					parent_id: opts.parentId,
					id: opts.assistantMessageId,
					session_id: opts.sessionId,
					...(opts.machineId ? { machine_id: opts.machineId } : {}),
					...(opts.toolApprovalMode
						? { params: { tool_approval_mode: opts.toolApprovalMode } }
						: {}),
					user_message: {
						id: opts.userMessageId,
						role: 'user',
						content: opts.content,
						parentId: opts.parentId,
						models: [opts.model],
						timestamp: Math.floor(Date.now() / 1000)
					},
					// The server rebuilds the conversation from the stored chat.
					messages: [{ role: 'user', content: opts.content }]
				})
			}
		);
	}
}
