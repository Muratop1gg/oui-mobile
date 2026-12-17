// Which phones belong to which Open WebUI user, and each user's secret webhook id.
// One small JSON file: a home server has a handful of users and devices.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export type Device = { token: string; platform: string; updatedAt: number };
type User = { hook: string; devices: Device[] };
type Data = { users: Record<string, User> };

const MAX_DEVICES = 10;

export class Store {
	private path: string;
	private data: Data = { users: {} };
	private saving: Promise<void> = Promise.resolve();

	constructor(path: string) {
		this.path = path;
	}

	async load(): Promise<void> {
		try {
			this.data = JSON.parse(await readFile(this.path, 'utf8')) as Data;
			this.data.users ??= {};
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
		}
	}

	private save(): Promise<void> {
		const json = JSON.stringify(this.data, null, 2);
		this.saving = this.saving.then(async () => {
			await mkdir(dirname(this.path), { recursive: true });
			await writeFile(`${this.path}.tmp`, json, { mode: 0o600 });
			await rename(`${this.path}.tmp`, this.path);
		});
		return this.saving;
	}

	/** Adds or refreshes a phone; returns the user's webhook id. */
	async register(userId: string, token: string, platform: string): Promise<string> {
		const user = (this.data.users[userId] ??= {
			hook: randomBytes(24).toString('base64url'),
			devices: []
		});
		user.devices = user.devices.filter((d) => d.token !== token);
		user.devices.unshift({ token, platform, updatedAt: Date.now() });
		user.devices = user.devices.slice(0, MAX_DEVICES);
		// A phone token belongs to one user: whoever signed in last on that phone.
		for (const [id, other] of Object.entries(this.data.users)) {
			if (id !== userId) other.devices = other.devices.filter((d) => d.token !== token);
		}
		await this.save();
		return user.hook;
	}

	async unregister(userId: string, token: string): Promise<void> {
		const user = this.data.users[userId];
		if (!user) return;
		user.devices = user.devices.filter((d) => d.token !== token);
		await this.save();
	}

	devicesForHook(hook: string): Device[] | null {
		for (const user of Object.values(this.data.users)) if (user.hook === hook) return user.devices;
		return null;
	}

	async dropToken(token: string): Promise<void> {
		for (const user of Object.values(this.data.users))
			user.devices = user.devices.filter((d) => d.token !== token);
		await this.save();
	}
}
