// Turns the JSON that Open WebUI posts to a webhook into the push the phone shows.
// Shapes (Open WebUI 0.14, utils/notifications.py + utils/webhook.py):
//   chat finished:  {action:'chat', title, message, url}
//   chat failed:    {action:'chat_failed', title, message, url}
//   channel:        {action:'channel', title, message, url}
//   calendar:       {action:'calendar_alert', title, minutes_until, event_id}
//   test / notify:  {action:'test'|'notify', title?, message?}
//   anything else:  the event itself {event, message, data:{...}, subject:{...}}

export type Push = { title: string; body: string; url: string; tag: string };

const MAX_BODY = 1000;

type Json = Record<string, unknown>;

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

function clean(text: string): string {
	return (
		text
			.replace(/<details\b[^>]*>[\s\S]*?(<\/details>|$)/gi, '')
			// A notification shows plain text: drop the common Markdown marks.
			.replace(/```[a-z]*\n?/gi, '')
			.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
			.replace(/(\*\*|__|`|~~)/g, '')
			.replace(/^\s{0,3}(#{1,6}|>|[-*+])\s+/gm, '')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, MAX_BODY)
	);
}

/** Only the path of the page: the phone opens it on the server it is connected to. */
function pagePath(url: string): string {
	if (!url) return '';
	try {
		const u = new URL(url, 'http://x');
		return u.pathname + u.search + u.hash;
	} catch {
		return '';
	}
}

export function toPush(p: Json): Push {
	const action = str(p.action);
	const title = str(p.title);
	const message = str(p.message);
	const url = pagePath(str(p.url));
	switch (action) {
		case 'chat':
			return { title: title || 'Ответ готов', body: clean(message), url, tag: url || 'chat' };
		case 'chat_failed':
			return { title: title || 'Ошибка в чате', body: clean(message), url, tag: url || 'chat' };
		case 'channel':
			return { title: `#${title}`, body: clean(message), url, tag: url || `channel:${title}` };
		case 'calendar_alert':
			return {
				title: title || 'Календарь',
				body: 'Скоро начнётся',
				url: '/calendar',
				tag: `calendar:${str(p.event_id)}`
			};
		case 'test':
			return { title: 'OUI Mobile', body: 'Уведомления работают', url: '', tag: 'test' };
		case 'notify':
			return { title: title || 'Open WebUI', body: clean(message), url: '', tag: '' };
	}
	const event = str(p.event);
	const data = (p.data && typeof p.data === 'object' ? p.data : {}) as Json;
	const subject = (p.subject && typeof p.subject === 'object' ? p.subject : {}) as Json;
	const chatId = str(data.chat_id) || (str(subject.type) === 'chat' ? str(subject.id) : '');
	const path = pagePath(str(data.url)) || (chatId ? `/c/${encodeURIComponent(chatId)}` : '');
	const body = clean(
		str(data.message) || str(data.preview) || str(data.content_preview) || str(data.error)
	);
	const titles: Record<string, string> = {
		'automation.run_failed': 'Автоматизация не выполнилась'
	};
	return {
		title: titles[event] || message || event || 'Open WebUI',
		body,
		url: path,
		tag: path || event
	};
}
