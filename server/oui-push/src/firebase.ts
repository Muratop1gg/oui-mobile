// Firebase: the public app settings for the phones (from google-services.json) and
// sending through FCM HTTP v1 with the service account (signed JWT, no SDK).
import { createSign } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export type PublicFirebase = {
	projectId: string;
	apiKey: string;
	senderId: string;
	/** Firebase app id for each Android package name. */
	apps: Record<string, string>;
};

type GoogleServices = {
	project_info?: { project_id?: string; project_number?: string };
	client?: {
		client_info?: { mobilesdk_app_id?: string; android_client_info?: { package_name?: string } };
		api_key?: { current_key?: string }[];
	}[];
};

export function parseGoogleServices(json: GoogleServices): PublicFirebase {
	const projectId = json.project_info?.project_id;
	const senderId = json.project_info?.project_number;
	const apps: Record<string, string> = {};
	let apiKey = '';
	for (const c of json.client ?? []) {
		const pkg = c.client_info?.android_client_info?.package_name;
		const appId = c.client_info?.mobilesdk_app_id;
		if (pkg && appId) apps[pkg] = appId;
		apiKey ||= c.api_key?.[0]?.current_key ?? '';
	}
	if (!projectId || !senderId || !apiKey || Object.keys(apps).length === 0) {
		throw new Error('google-services.json: no project id, sender id, API key or Android app');
	}
	return { projectId, apiKey, senderId, apps };
}

type ServiceAccount = {
	client_email: string;
	private_key: string;
	project_id: string;
	token_uri?: string;
};

export type SendResult = 'ok' | 'unregistered' | 'error';

export class Fcm {
	private account: ServiceAccount;
	private apiBase: string;
	private accessToken: { value: string; expiresAt: number } | null = null;

	constructor(account: ServiceAccount, apiBase = 'https://fcm.googleapis.com') {
		this.account = account;
		this.apiBase = apiBase;
	}

	static async fromFile(path: string, apiBase?: string): Promise<Fcm> {
		const account = JSON.parse(await readFile(path, 'utf8')) as ServiceAccount;
		if (!account.client_email || !account.private_key || !account.project_id) {
			throw new Error(`${path}: not a Firebase service account key`);
		}
		return new Fcm(account, apiBase);
	}

	get projectId(): string {
		return this.account.project_id;
	}

	private async token(): Promise<string> {
		const now = Math.floor(Date.now() / 1000);
		if (this.accessToken && this.accessToken.expiresAt - 60 > now) return this.accessToken.value;
		const tokenUri = this.account.token_uri ?? 'https://oauth2.googleapis.com/token';
		const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
		const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
			iss: this.account.client_email,
			scope: 'https://www.googleapis.com/auth/firebase.messaging',
			aud: tokenUri,
			iat: now,
			exp: now + 3600
		})}`;
		const signature = createSign('RSA-SHA256')
			.update(unsigned)
			.sign(this.account.private_key, 'base64url');
		const res = await fetch(tokenUri, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
				assertion: `${unsigned}.${signature}`
			})
		});
		if (!res.ok) throw new Error(`Google OAuth: ${res.status} ${await res.text()}`);
		const body = (await res.json()) as { access_token: string; expires_in: number };
		this.accessToken = { value: body.access_token, expiresAt: now + body.expires_in };
		return body.access_token;
	}

	/** Sends a data message; `unregistered` means the phone token is gone for good. */
	async send(token: string, data: Record<string, string>): Promise<SendResult> {
		const res = await fetch(`${this.apiBase}/v1/projects/${this.projectId}/messages:send`, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${await this.token()}`,
				'Content-Type': 'application/json'
			},
			body: JSON.stringify({ message: { token, data, android: { priority: 'high' } } })
		});
		if (res.ok) return 'ok';
		const text = await res.text();
		if (res.status === 404 || text.includes('UNREGISTERED')) return 'unregistered';
		console.error(`FCM ${res.status}: ${text.slice(0, 300)}`);
		return 'error';
	}
}
