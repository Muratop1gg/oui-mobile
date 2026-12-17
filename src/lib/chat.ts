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
