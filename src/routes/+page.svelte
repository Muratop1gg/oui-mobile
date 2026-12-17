<!--
	Start page, bundled in the app. Shown the first time (server address), from the shortcut
	"Сменить сервер" (`?change=1`) and when the saved server doesn't answer at start
	(`?offline=1`). Otherwise the app opens the server's last page directly.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import AsciiDonut from '#lib/components/start/ascii-donut.svelte';
	import {
		checkServer,
		defaultPushUrl,
		loadConnection,
		normalizePushUrl,
		normalizeServerUrl,
		openServer,
		type Connection
	} from '#lib/connection.js';

	type Mode = 'loading' | 'form' | 'offline';

	let mode = $state<Mode>('loading');
	let saved = $state<(Connection & { lastPath: string }) | null>(null);
	let address = $state('');
	let pushUrl = $state('');
	let showAdvanced = $state(false);
	let error = $state<string | null>(null);
	let busy = $state(false);

	let pushPlaceholder = $derived.by(() => {
		try {
			return address.trim()
				? defaultPushUrl(normalizeServerUrl(address))
				: 'https://ai.example.com/oui-push';
		} catch {
			return '';
		}
	});

	let host = $derived.by(() => {
		try {
			return saved ? new URL(saved.server).host : '';
		} catch {
			return saved?.server ?? '';
		}
	});

	onMount(async () => {
		saved = await loadConnection().catch(() => null);
		const params = new URL(window.location.href).searchParams;
		if (saved) {
			address = saved.server;
			if (saved.pushUrl !== defaultPushUrl(saved.server)) {
				pushUrl = saved.pushUrl;
				showAdvanced = true;
			}
		}
		if (saved && params.has('offline')) {
			mode = 'offline';
			error = null;
		} else if (saved && !params.has('change')) {
			// Opened without a reason (e.g. `tauri dev`): go straight to the server.
			void openServer(saved, saved.lastPath);
		} else {
			mode = 'form';
		}
	});

	async function retry() {
		if (!saved) return;
		busy = true;
		error = null;
		try {
			await checkServer(saved.server);
			await openServer(saved, saved.lastPath);
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
			busy = false;
		}
	}

	async function connect(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		busy = true;
		try {
			const server = normalizeServerUrl(address);
			await checkServer(server);
			const push = pushUrl.trim() ? normalizePushUrl(pushUrl) : defaultPushUrl(server);
			await openServer({ server, pushUrl: push }, server === saved?.server ? saved.lastPath : '/');
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
			busy = false;
		}
	}
</script>

<main class="relative flex flex-1 flex-col overflow-hidden">
	<!-- Background -->
	<div class="absolute inset-x-0 top-0 flex h-[70%] items-center justify-center">
		<AsciiDonut class="text-[3vw] text-foreground/35 sm:text-[12px] dark:text-foreground/40" />
	</div>
	<div
		class="absolute inset-0 bg-gradient-to-b from-transparent from-50% via-background/70 via-70% to-background"
	></div>

	<div
		class="relative mt-auto flex w-full flex-col gap-6 px-6 pt-10 pb-8 sm:mx-auto sm:my-auto sm:max-w-sm"
	>
		<header class="flex items-center gap-3">
			<svg viewBox="0 0 24 24" class="size-10 shrink-0" aria-hidden="true">
				<path
					fill="currentColor"
					fill-rule="evenodd"
					d="M12 2.5a9 9 0 0 0-7.79 13.5l-1.36 4.1a.6.6 0 0 0 .76.76l4.1-1.36A9 9 0 1 0 12 2.5zm0 4.6a4.4 4.4 0 1 1 0 8.8 4.4 4.4 0 0 1 0-8.8z"
				/>
			</svg>
			<div>
				<h1 class="text-2xl font-semibold tracking-tight">OUI Mobile</h1>
				<p class="text-sm text-muted-foreground">Ваш Open WebUI в кармане</p>
			</div>
		</header>

		{#if mode === 'offline' && saved}
			<section
				class="grid gap-4 rounded-2xl border bg-background/70 p-5 shadow-lg backdrop-blur-xl"
			>
				<div class="grid gap-1">
					<h2 class="font-medium">Нет связи с сервером</h2>
					<p class="text-sm break-all text-muted-foreground">{host}</p>
				</div>
				{#if error}
					<p class="text-sm text-destructive">{error}</p>
				{/if}
				<Button class="h-12 rounded-xl text-base" disabled={busy} onclick={retry}>
					{busy ? 'Подключаюсь…' : 'Повторить'}
				</Button>
				<Button
					variant="ghost"
					class="h-10 rounded-xl"
					onclick={() => {
						error = null;
						mode = 'form';
					}}
				>
					Сменить сервер
				</Button>
			</section>
		{:else if mode === 'form'}
			<form
				class="grid gap-4 rounded-2xl border bg-background/70 p-5 shadow-lg backdrop-blur-xl"
				onsubmit={connect}
			>
				<div class="grid gap-2">
					<Label for="server">Адрес сервера</Label>
					<Input
						id="server"
						class="h-12 rounded-xl text-base"
						bind:value={address}
						placeholder="ai.example.com"
						autocapitalize="off"
						autocomplete="url"
						inputmode="url"
						spellcheck={false}
						required
					/>
				</div>

				{#if showAdvanced}
					<div class="grid gap-2">
						<Label for="push">Сервис уведомлений</Label>
						<Input
							id="push"
							class="h-11 rounded-xl"
							bind:value={pushUrl}
							placeholder={pushPlaceholder}
							autocapitalize="off"
							inputmode="url"
							spellcheck={false}
						/>
						<p class="text-xs text-muted-foreground">
							Пусто: адрес по умолчанию. Без сервиса приложение работает, но без уведомлений.
						</p>
					</div>
				{/if}

				{#if error}
					<p class="text-sm text-destructive">{error}</p>
				{/if}

				<Button type="submit" class="h-12 rounded-xl text-base" disabled={busy || !address.trim()}>
					{busy ? 'Проверяю…' : 'Подключиться'}
				</Button>

				{#if !showAdvanced}
					<button
						type="button"
						class="justify-self-center text-sm text-muted-foreground underline-offset-4 hover:underline"
						onclick={() => (showAdvanced = true)}
					>
						Настроить уведомления
					</button>
				{/if}
			</form>
		{/if}
	</div>
</main>
