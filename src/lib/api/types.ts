/** Subset of Open WebUI response shapes that the app uses. */

export interface ServerConfig {
	name?: string;
	version?: string;
	features?: Record<string, unknown>;
}

export interface SessionUser {
	id: string;
	email: string;
	name: string;
	role: string;
	profile_image_url?: string;
	token: string;
}

export interface Model {
	id: string;
	name: string;
	owned_by?: string;
}

export interface ChatListItem {
	id: string;
	title: string;
	updated_at: number;
	created_at: number;
}

export interface Message {
	id: string;
	parentId: string | null;
	childrenIds: string[];
	role: 'user' | 'assistant' | 'system';
	content: string;
	model?: string;
	done?: boolean;
	error?: { content?: string } | boolean | null;
	timestamp?: number;
}

export interface ChatHistory {
	messages: Record<string, Message>;
	currentId: string | null;
}

export interface Chat {
	id: string;
	title: string;
	chat: {
		title?: string;
		models?: string[];
		history: ChatHistory;
	};
	updated_at: number;
}

/** Payload of the Socket.IO `events` channel. */
export interface ChatEvent {
	chat_id: string;
	message_id: string;
	data: { type: string; data: Record<string, unknown> };
}
