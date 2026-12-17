/** Subset of Open WebUI response shapes that the app uses. */

export interface ServerConfig {
	name?: string;
	version?: string;
	/** Only returned in full to signed-in users. */
	features?: {
		enable_tool_permissions?: boolean;
		enable_tool_permissions_auto?: boolean;
		enable_machines?: boolean;
		enable_automations?: boolean;
		enable_notifications?: boolean;
		[key: string]: unknown;
	};
}

/** Open Terminal or other machine the agent can work on (GET /api/v1/machines/). */
export interface Machine {
	id: string;
	name: string;
	scope?: string;
}

/** How tool calls run: everything at once, ask first, or let the server decide. */
export type ToolApprovalMode = 'full' | 'ask' | 'auto';

/** Items of a message's `output` (Open Responses style, Open WebUI 0.14+). */
export interface OutputMessageItem {
	type: 'message';
	id: string;
	status?: string;
	role?: string;
	content: { type: string; text?: string }[];
}

export interface FunctionCallItem {
	type: 'function_call';
	id: string;
	call_id: string;
	name: string;
	arguments: string;
	/** in_progress | pending (waiting for the user) | queued | completed | rejected | failed */
	status: string;
	approved?: boolean;
	tool_type?: string;
}

export interface FunctionCallOutputItem {
	type: 'function_call_output';
	id: string;
	call_id: string;
	output: { type: string; text?: string }[];
	status: string;
}

export type OutputItem =
	| OutputMessageItem
	| FunctionCallItem
	| FunctionCallOutputItem
	| { type: string; id?: string; [key: string]: unknown };

export interface AskUserQuestion {
	id: string;
	header: string;
	question: string;
	options: { label: string; description: string }[];
	allow_other: boolean;
}

/** Answer for one ask_user question, keyed by question id in the resolve call. */
export type AskUserAnswer =
	| { type: 'option'; option_index: number; label: string; description: string }
	| { type: 'other'; text: string };

export interface ResolveToolCall {
	call_id: string;
	action: 'approve' | 'reject' | 'answer';
	answers?: Record<string, AskUserAnswer>;
	timed_out?: boolean;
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
	/** A reply is being generated right now. */
	active?: boolean;
	/** A tool call or ask_user question waits for the user. */
	pending_approval?: boolean;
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
	output?: OutputItem[];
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
		params?: { tool_approval_mode?: ToolApprovalMode; [key: string]: unknown };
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
