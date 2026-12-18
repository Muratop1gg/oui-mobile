// tts-router: puts the right Chatterbox voice on every piece of text Open WebUI reads aloud.
//
//   Open WebUI --POST /v1/audio/speech--> tts-router (picks a voice by the text's language)
//              --> chatterbox-tts-api /v1/audio/speech --> audio back to Open WebUI
//   Open WebUI tool "Голос озвучки" --GET /voices, POST /select--> tts-router (voice per user)
//
// Node 22.18+ runs this TypeScript directly (type stripping); no dependencies.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { AUTO, applyChoice, findVoice, pickVoice, type Prefs, type Voice } from './pick.ts';

const env = process.env;
const PORT = Number(env.PORT ?? 4124);
const UPSTREAM = (env.UPSTREAM_URL ?? 'http://chatterbox:4123').replace(/\/+$/, '');
const DATA_DIR = env.DATA_DIR ?? '/data';
const USER_HEADER = (env.USER_HEADER ?? 'X-OpenWebUI-User-Id').toLowerCase();
const SCRIPTS = { cyrillic: env.CYRILLIC_LANGUAGE ?? 'ru', latin: env.LATIN_LANGUAGE ?? 'en' };
// DEFAULT_VOICES=ru:anna,en:emma
const DEFAULTS: Record<string, string> = Object.fromEntries(
	(env.DEFAULT_VOICES ?? '')
		.split(',')
		.map((p) => p.split(':').map((s) => s.trim()))
		.filter((p) => p.length === 2 && p[0] && p[1])
);
const MAX_BODY = 1024 * 1024;
const LIBRARY_TTL = 30_000;
// Requests without a user header (forwarding is off in Open WebUI) use the last choice anyone made.
const ANYONE = '*';

class HttpError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

function send(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, { 'Content-Type': 'application/json' });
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
		if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
		return body as Record<string, unknown>;
	} catch {
		throw new HttpError(400, 'invalid JSON');
	}
}

// --- voice library of chatterbox-tts-api (GET /v1/voices) ---

let library: Voice[] = [];
let libraryAt = 0;

async function voices(fresh = false): Promise<Voice[]> {
	if (!fresh && Date.now() - libraryAt < LIBRARY_TTL) return library;
	try {
		const r = await fetch(`${UPSTREAM}/v1/voices`, { signal: AbortSignal.timeout(10_000) });
		if (!r.ok) throw new Error(`HTTP ${r.status}`);
		const data = (await r.json()) as { voices?: Partial<Voice>[] };
		library = (data.voices ?? [])
			.filter((v) => typeof v.name === 'string')
			.map((v) => ({ name: v.name!, language: v.language ?? 'en', aliases: v.aliases ?? [] }));
		libraryAt = Date.now();
	} catch (e) {
		console.error(`voice library at ${UPSTREAM} unavailable:`, (e as Error).message);
		if (fresh && !library.length) throw new HttpError(502, `Chatterbox unreachable at ${UPSTREAM}`);
	}
	return library;
}

// --- choices made through the tool, per Open WebUI user ---

const prefsPath = join(DATA_DIR, 'prefs.json');
let prefs: Record<string, Prefs> = {};
let saving: Promise<void> = Promise.resolve();

try {
	prefs = JSON.parse(await readFile(prefsPath, 'utf8')) as Record<string, Prefs>;
} catch (e) {
	if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
}

function savePrefs(): Promise<void> {
	const json = JSON.stringify(prefs, null, 2);
	saving = saving.then(async () => {
		await mkdir(DATA_DIR, { recursive: true });
		await writeFile(`${prefsPath}.tmp`, json);
		await rename(`${prefsPath}.tmp`, prefsPath);
	});
	return saving;
}

function prefsFor(user: string | undefined): Prefs | undefined {
	return user ? prefs[user] : prefs[ANYONE];
}

function headerUser(req: IncomingMessage): string | undefined {
	const v = req.headers[USER_HEADER];
	return (Array.isArray(v) ? v[0] : v) || undefined;
}

// --- routes ---

async function speech(req: IncomingMessage, res: ServerResponse): Promise<void> {
	const body = await readJson(req);
	const text = typeof body.input === 'string' ? body.input : '';
	const requested = typeof body.voice === 'string' ? body.voice : undefined;
	const mine = prefsFor(headerUser(req));
	const pick = pickVoice({
		text,
		requested: requested === AUTO ? undefined : requested,
		library: await voices(),
		prefs: mine,
		defaults: DEFAULTS,
		scripts: SCRIPTS
	});
	if (pick.voice) body.voice = pick.voice;
	else delete body.voice;
	if (body.exaggeration === undefined && mine?.exaggeration !== undefined) {
		body.exaggeration = mine.exaggeration;
	}
	// Only the decision is logged, never the text.
	console.log(
		`speech: ${pick.language ?? '?'} -> ${pick.voice ?? 'default sample'} (${pick.reason})`
	);

	const headers: Record<string, string> = { 'Content-Type': 'application/json' };
	if (req.headers.authorization) headers.Authorization = req.headers.authorization;
	let r: Response;
	try {
		r = await fetch(`${UPSTREAM}/v1/audio/speech`, {
			method: 'POST',
			headers,
			body: JSON.stringify(body)
		});
	} catch (e) {
		throw new HttpError(502, `Chatterbox unreachable at ${UPSTREAM}: ${(e as Error).message}`);
	}
	res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') ?? 'audio/wav' });
	if (!r.body) return void res.end();
	Readable.fromWeb(r.body as import('node:stream/web').ReadableStream).pipe(res);
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
	const url = new URL(req.url ?? '/', 'http://x');
	const path = url.pathname.replace(/\/+$/, '') || '/';
	const method = req.method ?? 'GET';

	if (method === 'GET' && (path === '/' || path === '/health')) return send(res, 200, { ok: true });

	if (method === 'POST' && (path === '/v1/audio/speech' || path === '/audio/speech')) {
		return speech(req, res);
	}

	// Lists for the Open WebUI Audio settings (engine OpenAI, base URL .../v1).
	if (method === 'GET' && (path === '/v1/audio/models' || path === '/audio/models')) {
		return send(res, 200, { models: [{ id: 'tts-1' }] });
	}
	if (method === 'GET' && (path === '/v1/audio/voices' || path === '/audio/voices')) {
		const list = await voices();
		return send(res, 200, {
			voices: [
				{ id: AUTO, name: 'Auto (by language)' },
				...list.map((v) => ({ id: v.name, name: `${v.name} (${v.language})` }))
			]
		});
	}

	// For the Open WebUI tool.
	if (method === 'GET' && path === '/voices') {
		const user = url.searchParams.get('user') ?? undefined;
		const mine = prefsFor(user);
		return send(res, 200, {
			voices: await voices(true),
			selected: mine?.voices ?? {},
			exaggeration: mine?.exaggeration ?? null,
			defaults: DEFAULTS
		});
	}
	if (method === 'POST' && path === '/select') {
		const body = await readJson(req);
		const user = typeof body.user === 'string' && body.user ? body.user : ANYONE;
		const list = await voices(true);
		let next: Prefs;
		try {
			next = applyChoice(prefsFor(user) ?? { voices: {} }, list, body);
		} catch (e) {
			throw new HttpError(400, (e as Error).message);
		}
		prefs[user] = next;
		prefs[ANYONE] = next;
		await savePrefs();
		const chosen = typeof body.voice === 'string' ? findVoice(list, body.voice.trim()) : undefined;
		return send(res, 200, {
			ok: true,
			selected: next.voices,
			exaggeration: next.exaggeration ?? null,
			...(chosen ? { language: chosen.language } : {})
		});
	}

	throw new HttpError(404, 'not found');
}

createServer((req, res) => {
	route(req, res).catch((e: unknown) => {
		const status = e instanceof HttpError ? e.status : 500;
		if (status === 500) console.error(e);
		if (res.headersSent) return void res.destroy();
		send(res, status, { detail: e instanceof Error ? e.message : String(e) });
	});
}).listen(PORT, () => {
	console.log(`tts-router on :${PORT} -> ${UPSTREAM}, scripts ${JSON.stringify(SCRIPTS)}`);
});
