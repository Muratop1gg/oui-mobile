<!--
	Start page, bundled in the app. The first time it asks for the server; after that it
	checks the saved server and opens its web interface (Open WebUI itself, in the server's
	version). `?change=1` (shortcut "Сменить сервер") stays here to pick another one.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import {
		checkServer,
		defaultPushUrl,
		loadConnection,
		normalizePushUrl,
		normalizeServerUrl,
		openServer,
		saveConnection,
		type Connection
	} from '#lib/connection.js';

	type Mode = 'loading' | 'connecting' | 'form';

	let mode = $state<Mode>('loading');
	let saved = $state<Connection | null>(null);
	let address = $state('');
	let pushUrl = $state('');
	let pushEdited = $state(false);
	let showAdvanced = $state(false);
	let error = $state<string | null>(null);
	let busy = $state(false);
	let controller: AbortController | null = null;

	// The push field follows the server address until the user edits it.
	let pushPlaceholder = $derived.by(() => {
		try {
			return address.trim()
				? defaultPushUrl(normalizeServerUrl(address))
				: 'https://ai.example.com/oui-push';
		} catch {
			return '';
		}
	});

	onMount(async () => {
		saved = await loadConnection();
		if (saved) {
			address = saved.server;
			pushUrl = saved.pushUrl;
			pushEdited = saved.pushUrl !== defaultPushUrl(saved.server);
		}
		const change = new URL(window.location.href).searchParams.has('change');
		if (saved && !change) void reconnect(saved);
		else mode = 'form';
	});

	async function reconnect(c: Connection) {
		mode = 'connecting';
		error = null;
		controller = new AbortController();
		try {
			await checkServer(c.server, controller.signal);
			await openServer(c);
		} catch (err) {
			if (controller.signal.aborted) return;
			error = err instanceof Error ? err.message : String(err);
		}
	}

	function cancel() {
		controller?.abort();
		error = null;
		mode = 'form';
	}

	async function connect(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		busy = true;
		try {
			const server = normalizeServerUrl(address);
			await checkServer(server);
			const c: Connection = {
				server,
				pushUrl: pushEdited && pushUrl.trim() ? normalizePushUrl(pushUrl) : defaultPushUrl(server)
			};
			await saveConnection(c);
			await openServer(c);
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
			busy = false;
		}
	}
</script>

<main class="flex flex-1 items-center justify-center p-4">
	{#if mode === 'connecting' && saved}
		<Card.Root class="w-full max-w-sm">
			<Card.Header>
				<Card.Title>{error ? 'Не удалось подключиться' : 'Подключение…'}</Card.Title>
				<Card.Description class="break-all">{saved.server}</Card.Description>
			</Card.Header>
			<Card.Content class="grid gap-3">
				{#if error}
					<p class="text-sm text-destructive">{error}</p>
					<Button onclick={() => saved && reconnect(saved)}>Повторить</Button>
				{/if}
				<Button variant="outline" onclick={cancel}>Сменить сервер</Button>
			</Card.Content>
		</Card.Root>
	{:else if mode === 'form'}
		<Card.Root class="w-full max-w-sm">
			<Card.Header>
				<Card.Title>Подключение к серверу</Card.Title>
				<Card.Description>
					Адрес вашего сервера Open WebUI, например ai.example.com
				</Card.Description>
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

					{#if showAdvanced}
						<div class="grid gap-2">
							<Label for="push">Сервис уведомлений (oui-push)</Label>
							<Input
								id="push"
								value={pushEdited ? pushUrl : ''}
								oninput={(e) => {
									pushUrl = e.currentTarget.value;
									pushEdited = true;
								}}
								placeholder={pushPlaceholder}
								autocapitalize="off"
								inputmode="url"
							/>
							<p class="text-xs text-muted-foreground">
								Пусто: адрес по умолчанию. Если сервис не установлен, приложение работает без
								уведомлений.
							</p>
						</div>
					{:else}
						<button
							type="button"
							class="justify-self-start text-sm text-muted-foreground underline-offset-4 hover:underline"
							onclick={() => (showAdvanced = true)}
						>
							Настроить уведомления
						</button>
					{/if}

					{#if error}
						<p class="text-sm text-destructive">{error}</p>
					{/if}
					<Button type="submit" disabled={busy || !address.trim()}>
						{busy ? 'Проверяю…' : 'Подключиться'}
					</Button>
				</form>
			</Card.Content>
		</Card.Root>
	{/if}
</main>
