import type {
	AskUserQuestion,
	ChatHistory,
	FunctionCallItem,
	FunctionCallOutputItem,
	Message,
	OutputItem,
	OutputMessageItem
} from '#lib/api/types.js';

/** Messages on the active branch, from the first message to `history.currentId`. */
export function activeBranch(history: ChatHistory | undefined): Message[] {
	if (!history?.currentId) return [];
	const out: Message[] = [];
	let id: string | null = history.currentId;
	const seen = new Set<string>();
	while (id && history.messages[id] && !seen.has(id)) {
		seen.add(id);
		out.push(history.messages[id]);
		id = history.messages[id].parentId;
	}
	return out.reverse();
}

type Payload = Record<string, unknown>;

export function isFunctionCall(item: OutputItem): item is FunctionCallItem {
	return item.type === 'function_call';
}

export function isFunctionCallOutput(item: OutputItem): item is FunctionCallOutputItem {
	return item.type === 'function_call_output';
}

export function isOutputMessage(item: OutputItem): item is OutputMessageItem {
	return item.type === 'message';
}

/** Text of one output message item. */
export function messageText(item: OutputMessageItem): string {
	return (item.content ?? [])
		.filter((part) => part?.type === 'output_text' && typeof part.text === 'string')
		.map((part) => part.text)
		.join('');
}

/** Text of a tool result. */
export function callOutputText(item: FunctionCallOutputItem | undefined): string {
	return (item?.output ?? []).map((part) => part?.text ?? '').join('');
}

/** A tool call that waits for the user (approve/deny, or answer for ask_user). */
export function isAwaitingUser(call: FunctionCallItem): boolean {
	return call.status === 'pending' || call.status === 'requires_approval';
}

/** Questions of an ask_user call, or [] when its arguments are not parsable yet. */
export function askUserQuestions(call: FunctionCallItem): AskUserQuestion[] {
	try {
		const args = JSON.parse(call.arguments || '{}');
		const allowOther = args.allow_other !== false;
		return (Array.isArray(args.questions) ? args.questions : []).map(
			(q: Partial<AskUserQuestion>, i: number) => ({
				id: String(q.id ?? i),
				header: q.header || `Вопрос ${i + 1}`,
				question: q.question ?? '',
				options: Array.isArray(q.options) ? q.options : [],
				allow_other: q.allow_other ?? allowOther
			})
		);
	} catch {
		return [];
	}
}

/** Text of all assistant message items in an `output` array. */
function outputText(output: unknown): string | null {
	if (!Array.isArray(output)) return null;
	return (output as OutputItem[]).filter(isOutputMessage).map(messageText).join('');
}

function upsertItem(msg: Message, item: OutputItem) {
	msg.output ??= [];
	const i = msg.output.findIndex((o) => o.id && o.id === item.id);
	if (i >= 0) msg.output[i] = item;
	else msg.output.push(item);
}

/** Last applied `response:completion` sequence number per message, to drop repeats. */
const sequences = new Map<string, number>();

/**
 * Applies one Socket.IO `events` payload to a message. Returns true if it changed.
 *
 * Open WebUI 0.14 streams `response:completion` events (Open Responses style):
 * text deltas, and tool calls as output_item.added / arguments.delta / output_item.done.
 * Each `chat:completion` with `output` is the authoritative snapshot, and the last
 * one has `done: true`. A tool call with status `pending` waits for the user.
 * Older servers put `content` or OpenAI-style `choices` in `chat:completion`.
 */
export function applyChatEvent(msg: Message, type: string | undefined, data: Payload): boolean {
	if (type === 'response:completion') {
		const seq = typeof data.sequence === 'number' ? data.sequence : null;
		if (seq !== null) {
			if (seq <= (sequences.get(msg.id) ?? 0)) return false;
			sequences.set(msg.id, seq);
		}
		switch (data.type) {
			case 'response.output_text.delta': {
				if (typeof data.delta !== 'string') return false;
				msg.content += data.delta;
				const itemId = data.item_id as string | undefined;
				let item = msg.output?.find((o) => o.id === itemId) as OutputMessageItem | undefined;
				if (!item && itemId) {
					item = {
						type: 'message',
						id: itemId,
						role: 'assistant',
						content: [{ type: 'output_text', text: '' }]
					};
					upsertItem(msg, item);
					item = msg.output!.find((o) => o.id === itemId) as OutputMessageItem;
				}
				if (item) {
					const part = item.content.find((p) => p.type === 'output_text');
					if (part) part.text = (part.text ?? '') + data.delta;
					else item.content.push({ type: 'output_text', text: data.delta });
				}
				return true;
			}
			case 'response.output_item.added':
			case 'response.output_item.done':
				if (data.item && typeof data.item === 'object') {
					upsertItem(msg, { ...(data.item as OutputItem) });
					return true;
				}
				return false;
			case 'response.function_call_arguments.delta': {
				const call = msg.output?.find((o) => o.id === data.item_id);
				if (call && isFunctionCall(call) && typeof data.delta === 'string') {
					call.arguments = (call.arguments ?? '') + data.delta;
					return true;
				}
				return false;
			}
			default:
				return false;
		}
	}
	if (type === 'chat:completion') {
		let changed = false;
		if (Array.isArray(data.output)) {
			msg.output = data.output as OutputItem[];
			const text = outputText(data.output);
			if (text) msg.content = text;
			changed = true;
		} else if (typeof data.content === 'string' && data.content !== '') {
			msg.content = data.content;
			changed = true;
		} else if (Array.isArray(data.choices)) {
			const delta = (data.choices[0] as { delta?: { content?: string } })?.delta?.content;
			if (delta) {
				msg.content += delta;
				changed = true;
			}
		}
		if (data.error) {
			msg.error = data.error as Message['error'];
			changed = true;
		}
		if (data.done) {
			msg.done = true;
			sequences.delete(msg.id);
			changed = true;
		}
		return changed;
	}
	if (type === 'chat:message:error') {
		msg.error = (data.error as Message['error']) ?? true;
		return true;
	}
	return false;
}
