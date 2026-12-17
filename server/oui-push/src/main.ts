// oui-push: push notifications from Open WebUI to the OUI Mobile app.
//
//   phone --POST /register (Open WebUI token, FCM token)--> oui-push   (returns a webhook)
//   Open WebUI --POST /hook/<secret> (notification target)--> oui-push --FCM--> phone
//   phone --GET /config--> public Firebase settings (from google-services.json)
//
// Node 22.18+ runs this TypeScript directly (type stripping); no dependencies.
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { Fcm, parseGoogleServices, type PublicFirebase } from './firebase.ts';
import { toPush } from './payload.ts';
import { Store } from './store.ts';

const env = process.env;
const PORT = Number(env.PORT ?? 8787);
const OPENWEBUI_URL = (env.OPENWEBUI_URL ?? 'http://open-webui:8080').replace(/\/+$/, '');
const CONFIG_DIR = env.CONFIG_DIR ?? '/config';
const DATA_DIR = env.DATA_DIR ?? '/data';
const PUBLIC_URL = (env.PUBLIC_URL ?? '').replace(/\/+$/, '');
const BASE_PATH = (env.BASE_PATH ?? '/oui-push').replace(/\/+$/, '');
const MAX_BODY = 64 * 1024;

const firebase: PublicFirebase = parseGoogleServices(
	JSON.parse(
		await readFile(env.GOOGLE_SERVICES_JSON ?? join(CONFIG_DIR, 'google-services.json'), 'utf8')
	)
);
const fcm = await Fcm.fromFile(
	env.SERVICE_ACCOUNT_JSON ?? join(CONFIG_DIR, 'service-account.json'),
	env.FCM_API_BASE
);
if (fcm.projectId !== firebase.projectId) {
	throw new Error(
		`service-account.json is for "${fcm.projectId}", google-services.json for "${firebase.projectId}"`
	);
}
const store = new Store(join(DATA_DIR, 'devices.json'));
await store.load();

class HttpError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

function send(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, {
		'Content-Type': 'application/json',
		'Access-Control-Allow-Origin': '*',
		'Access-Control-Allow-Headers': 'Authorization, Content-Type',
		'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
	});
	res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req) {
		size += (chunk as Buffer).length;
		if (size > MAX_BODY) throw new HttpError(413, 'body too large');
		chunks.push(chunk as Buffer);
	}
	try {
		const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
		if (!body || typeof body !== 'object') throw new Error();
		return body as Record<string, unknown>;
	} catch {
		throw new HttpError(400, 'invalid JSON');
	}
}

/** The Open WebUI user behind a token (the same token the web interface uses). */
async function userOf(req: IncomingMessage): Promise<string> {
	const auth = req.headers.authorization ?? '';
	if (!/^Bearer\s+\S+/.test(auth)) throw new HttpError(401, 'no token');
	let res: Response;
	try {
		res = await fetch(`${OPENWEBUI_URL}/api/v1/auths/`, { headers: { Authorization: auth } });
	} catch (e) {
		throw new HttpError(502, `Open WebUI unreachable at ${OPENWEBUI_URL}: ${(e as Error).message}`);
	}
	if (res.status === 401 || res.status === 403) throw new HttpError(401, 'invalid token');
	if (!res.ok) throw new HttpError(502, `Open WebUI: ${res.status}`);
	const user = (await res.json()) as { id?: string };
	if (!user.id) throw new HttpError(401, 'invalid token');
	return user.id;
}

async function deliver(hook: string, payload: Record<string, unknown>): Promise<number> {
	const devices = store.devicesForHook(hook);
	if (!devices) throw new HttpError(404, 'unknown hook');
	const push = toPush(payload);
	let sent = 0;
	await Promise.all(
		devices.map(async (d) => {
			const result = await fcm.send(d.token, push).catch((e: Error) => {
				console.error('FCM send failed:', e.message);
				return 'error' as const;
			});
			if (result === 'ok') sent++;
			if (result === 'unregistered') await store.dropToken(d.token);
		})
	);
	return sent;
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
	let path = new URL(req.url ?? '/', 'http://x').pathname.replace(/\/+$/, '') || '/';
	// Works both behind a proxy that keeps the /oui-push prefix and one that strips it.
	if (BASE_PATH && (path === BASE_PATH || path.startsWith(`${BASE_PATH}/`))) {
		path = path.slice(BASE_PATH.length) || '/';
	}
	const method = req.method ?? 'GET';

	if (method === 'OPTIONS') return send(res, 204, null);
	if (method === 'GET' && (path === '/' || path === '/health')) return send(res, 200, { ok: true });
	if (method === 'GET' && path === '/config') return send(res, 200, { firebase });

	if (method === 'POST' && path === '/register') {
		const userId = await userOf(req);
		const body = await readJson(req);
		const token = typeof body.token === 'string' ? body.token.trim() : '';
		if (!token || token.length > 4096) throw new HttpError(400, 'token required');
		const platform = typeof body.platform === 'string' ? body.platform.slice(0, 20) : 'android';
		const hook = await store.register(userId, token, platform);
		return send(res, 200, {
			hookPath: `hook/${hook}`,
			...(PUBLIC_URL ? { hookUrl: `${PUBLIC_URL}/hook/${hook}` } : {})
		});
	}

	if (method === 'POST' && path === '/unregister') {
		const userId = await userOf(req);
		const body = await readJson(req);
		if (typeof body.token === 'string') await store.unregister(userId, body.token);
		return send(res, 200, { ok: true });
	}

	const hook = /^\/hook\/([A-Za-z0-9_-]{16,})$/.exec(path);
	if (method === 'POST' && hook) {
		const sent = await deliver(hook[1], await readJson(req));
		return send(res, 200, { ok: true, sent });
	}

	throw new HttpError(404, 'not found');
}

createServer((req, res) => {
	route(req, res).catch((e: unknown) => {
		const status = e instanceof HttpError ? e.status : 500;
		if (status === 500) console.error(e);
		send(res, status, { detail: e instanceof Error ? e.message : String(e) });
	});
}).listen(PORT, () => {
	console.log(
		`oui-push on :${PORT}, Open WebUI ${OPENWEBUI_URL}, Firebase project ${firebase.projectId} ` +
			`(${Object.keys(firebase.apps).join(', ')})`
	);
});
