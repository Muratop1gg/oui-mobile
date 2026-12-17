import type { ChatHistory, Message } from '#lib/api/types.js';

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

/** Text of the assistant message items in an Open Responses-style `output` array. */
function outputText(output: unknown): string | null {
	if (!Array.isArray(output)) return null;
	let text = '';
	for (const item of output as Payload[]) {
		if (item?.type !== 'message' || !Array.isArray(item.content)) continue;
		for (const part of item.content as Payload[]) {
			if (part?.type === 'output_text' && typeof part.text === 'string') text += part.text;
		}
	}
	return text;
}

/** Last applied `response:completion` sequence number per message, to drop repeats. */
const sequences = new Map<string, number>();

/**
 * Applies one Socket.IO `events` payload to a message. Returns true if it changed.
 *
 * Open WebUI 0.14 streams text as `response:completion` deltas
 * (`response.output_text.delta`) and ends with `chat:completion` holding
 * `done: true` and the full `output`. Older servers put `content` or
 * OpenAI-style `choices` in `chat:completion`; both are handled.
 */
export function applyChatEvent(msg: Message, type: string | undefined, data: Payload): boolean {
	if (type === 'response:completion') {
		if (data.type !== 'response.output_text.delta' || typeof data.delta !== 'string') return false;
		const seq = typeof data.sequence === 'number' ? data.sequence : null;
		if (seq !== null) {
			if (seq <= (sequences.get(msg.id) ?? 0)) return false;
			sequences.set(msg.id, seq);
		}
		msg.content += data.delta;
		return true;
	}
	if (type === 'chat:completion') {
		let changed = false;
		const full = typeof data.content === 'string' ? data.content : outputText(data.output);
		if (full !== null && full !== '') {
			msg.content = full;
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
