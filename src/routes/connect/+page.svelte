<script lang="ts">
	import { goto } from '$app/navigation';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { normalizeServerUrl, OpenWebUIClient } from '#lib/api/client.js';
	import { session } from '#lib/session.svelte.js';

	let address = $state(session.serverUrl ?? '');
	let error = $state<string | null>(null);
	let busy = $state(false);

	async function connect(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		busy = true;
		try {
			const url = normalizeServerUrl(address);
			const config = await new OpenWebUIClient(url).getConfig();
			if (!config || typeof config !== 'object' || !('version' in config || 'name' in config)) {
				throw new Error('По этому адресу не отвечает Open WebUI');
			}
			await session.setServer(url, config.name);
			await goto('/login');
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}
</script>

<main class="flex flex-1 items-center justify-center p-4">
	<Card.Root class="w-full max-w-sm">
		<Card.Header>
			<Card.Title>Подключение к серверу</Card.Title>
			<Card.Description>Адрес вашего сервера Open WebUI, например ai.example.com</Card.Description>
		</Card.Header>
		<Card.Content>
			<form class="grid gap-4" onsubmit={connect}>
				<div class="grid gap-2">
					<Label for="server">Адрес сервера</Label>
					<Input
						id="server"
						bind:value={address}
						placeholder="https://ai.example.com"
						autocapitalize="off"
						autocomplete="url"
						inputmode="url"
						required
					/>
				</div>
				{#if error}
					<p class="text-sm text-destructive">{error}</p>
				{/if}
				<Button type="submit" disabled={busy || !address.trim()}>
					{busy ? 'Проверяю…' : 'Подключиться'}
				</Button>
			</form>
		</Card.Content>
	</Card.Root>
</main>
