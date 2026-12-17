import { io, type Socket } from 'socket.io-client';
import type { ChatEvent } from './types';

/**
 * Real-time channel to Open WebUI. Replies, titles and status updates arrive as
 * `events` with the type in `data.type` (chat:completion, chat:active, chat:title, ...).
 * Needs a session JWT: API keys (sk-...) cannot connect.
 */
export function connectSocket(baseUrl: string, token: string, onEvent: (e: ChatEvent) => void) {
	const socket: Socket = io(baseUrl, {
		path: '/ws/socket.io',
		// WebSocket only: polling would hit CORS from the app's origin.
		transports: ['websocket'],
		auth: { token },
		reconnection: true,
		reconnectionDelay: 1000,
		reconnectionDelayMax: 5000
	});

	socket.on('connect', () => {
		socket.emit('user-join', { auth: { token } });
	});
	socket.on('events', onEvent);
	// Older servers used this channel name.
	socket.on('chat-events', onEvent);

	return socket;
}
