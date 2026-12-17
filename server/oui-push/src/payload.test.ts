import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseGoogleServices } from './firebase.ts';
import { toPush } from './payload.ts';

test('chat finished opens the chat page', () => {
	const p = toPush({
		action: 'chat',
		title: 'План поездки',
		message: '<details type="reasoning">думаю</details>Готово: вот план',
		url: 'https://ai.example.com/c/abc-123'
	});
	assert.deepEqual(p, {
		title: 'План поездки',
		body: 'Готово: вот план',
		url: '/c/abc-123',
		tag: '/c/abc-123'
	});
});

test('generic event uses chat id', () => {
	const p = toPush({
		event: 'automation.run_failed',
		message: 'Run failed',
		data: { chat_id: 'x1', error: 'boom' }
	});
	assert.equal(p.title, 'Автоматизация не выполнилась');
	assert.equal(p.url, '/c/x1');
	assert.equal(p.body, 'boom');
});

test('markdown is flattened', () => {
	const p = toPush({
		action: 'chat',
		message: '# Итог\n- **жирный** и `код`, [ссылка](https://x.y)'
	});
	assert.equal(p.body, 'Итог жирный и код, ссылка');
});

test('test notification', () => {
	assert.equal(toPush({ action: 'test', user_id: 'u' }).body, 'Уведомления работают');
});

test('google-services.json', () => {
	const f = parseGoogleServices({
		project_info: { project_id: 'p', project_number: '123' },
		client: [
			{
				client_info: {
					mobilesdk_app_id: '1:123:android:a',
					android_client_info: { package_name: 'io.x' }
				},
				api_key: [{ current_key: 'k' }]
			},
			{
				client_info: {
					mobilesdk_app_id: '1:123:android:b',
					android_client_info: { package_name: 'io.x.debug' }
				}
			}
		]
	});
	assert.deepEqual(f, {
		projectId: 'p',
		apiKey: 'k',
		senderId: '123',
		apps: { 'io.x': '1:123:android:a', 'io.x.debug': '1:123:android:b' }
	});
});
