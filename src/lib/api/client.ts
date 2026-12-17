import { httpFetch } from '#lib/platform.js';
import type {
	Automation,
	AutomationForm,
	AutomationRun,
	Chat,
	ChatListItem,
	InboxItem,
	InboxPage,
	Machine,
	Model,
	NotificationTarget,
	NotificationTargetForm,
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

	/** Schedules are read in the user's timezone, which only clients know. */
	updateTimezone(timezone: string) {
		return this.request<{ status: boolean }>('/api/v1/auths/update/timezone', {
			method: 'POST',
			body: JSON.stringify({ timezone })
		});
	}

	// Automations (scheduled tasks)

	/** Pages of 30. */
	getAutomations(page = 1) {
		return this.request<{ items: Automation[]; total: number }>(
			`/api/v1/automations/list?page=${page}`
		);
	}

	getAutomation(id: string) {
		return this.request<Automation>(`/api/v1/automations/${id}`);
	}

	createAutomation(form: AutomationForm) {
		return this.request<Automation>('/api/v1/automations/create', {
			method: 'POST',
			body: JSON.stringify(form)
		});
	}

	/** Replaces the whole automation: send back the fields that were not edited too. */
	updateAutomation(id: string, form: AutomationForm) {
		return this.request<Automation>(`/api/v1/automations/${id}/update`, {
			method: 'POST',
			body: JSON.stringify(form)
		});
	}

	toggleAutomation(id: string) {
		return this.request<Automation>(`/api/v1/automations/${id}/toggle`, { method: 'POST' });
	}

	/** Starts a run in the background; its result shows up in the runs list later. */
	runAutomation(id: string) {
		return this.request<Automation>(`/api/v1/automations/${id}/run`, { method: 'POST' });
	}

	deleteAutomation(id: string) {
		return this.request<boolean>(`/api/v1/automations/${id}/delete`, { method: 'DELETE' });
	}

	getAutomationRuns(id: string, skip = 0, limit = 20) {
		return this.request<AutomationRun[]>(
			`/api/v1/automations/${id}/runs?skip=${skip}&limit=${limit}`
		);
	}

	// Notifications

	/** Marks everything as seen and returns the first page, with `is_new` on fresh items. */
	openInbox() {
		return this.request<InboxPage & { count: number }>('/api/v1/notifications/inbox/open', {
			method: 'POST'
		});
	}

	getInbox(cursor: string | null = null) {
		const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
		return this.request<InboxPage>(`/api/v1/notifications/inbox${query}`);
	}

	/** Number of unseen items. */
	async getInboxCount(): Promise<number> {
		return (await this.request<{ count: number }>('/api/v1/notifications/inbox/count')).count;
	}

	markInboxRead(id: string) {
		return this.request<InboxItem>(`/api/v1/notifications/inbox/${id}`, { method: 'PATCH' });
	}

	async getNotificationTargets(): Promise<NotificationTarget[]> {
		const res = await this.request<{ targets: NotificationTarget[] }>(
			'/api/v1/notifications/targets'
		);
		return res.targets;
	}

	createNotificationTarget(form: NotificationTargetForm) {
		return this.request<NotificationTarget>('/api/v1/notifications/targets', {
			method: 'POST',
			body: JSON.stringify(form)
		});
	}

	updateNotificationTarget(id: string, form: NotificationTargetForm) {
		return this.request<NotificationTarget>(`/api/v1/notifications/targets/${id}`, {
			method: 'PUT',
			body: JSON.stringify(form)
		});
	}

	deleteNotificationTarget(id: string) {
		return this.request<{ ok: boolean }>(`/api/v1/notifications/targets/${id}`, {
			method: 'DELETE'
		});
	}

	testNotificationTarget(id: string) {
		return this.request<{ ok: boolean }>(`/api/v1/notifications/targets/${id}/test`, {
			method: 'POST'
		});
	}
}
