<script lang="ts">
	import { onMount } from 'svelte';
	import { openUrl } from '@tauri-apps/plugin-opener';
	import { toast } from 'svelte-sonner';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as Select from '#lib/components/ui/select/index.js';
	import { Separator } from '#lib/components/ui/separator/index.js';
	import { Switch } from '#lib/components/ui/switch/index.js';
	import { push, pushEvents } from '#lib/push.svelte.js';
	import { session } from '#lib/session.svelte.js';

	const DISTRIBUTORS_URL = 'https://unifiedpush.org/users/distributors/';
	const failures: Record<string, string> = {
		NETWORK: 'Нет сети. Попробуйте ещё раз, когда она появится.',
		ACTION_REQUIRED: 'Откройте приложение доставки: оно ждёт вашего действия.',
		VAPID_REQUIRED: 'Это приложение доставки требует ключ VAPID, Open WebUI его не поддерживает.',
		INTERNAL_ERROR: 'Приложение доставки не смогло выдать адрес.'
	};

	let busy = $state(false);
	let picked = $state('');

	const distributors = $derived(push.device?.distributors ?? []);
	const distributor = $derived(picked || push.device?.distributor || distributors[0]?.id || '');

	async function attempt(job: () => Promise<unknown>) {
		if (busy) return;
		busy = true;
		try {
			await job();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : String(err));
		} finally {
			busy = false;
		}
	}

	onMount(() => {
		if (push.supported) void attempt(() => push.sync());
	});

	async function enable(id: string) {
		if (!(await push.enable(id))) toast.error('Разрешите уведомления в настройках Android');
	}

	function toggleEvent(event: string) {
		const events = push.target?.events ?? [];
		return push.update({
			events: events.includes(event) ? events.filter((e) => e !== event) : [...events, event]
		});
	}

	async function test() {
		if (!session.client || !push.target) return;
		await session.client.testNotificationTarget(push.target.id);
		toast.success('Сервер отправил тестовое уведомление');
	}
</script>

<!-- Back from the distributor's app or the store: look for it again. -->
<svelte:document
	onvisibilitychange={() => {
		if (push.supported && document.visibilityState === 'visible') void push.sync();
	}}
/>

<header class="flex items-center gap-2 px-2 py-2">
	<Button size="icon" variant="ghost" aria-label="Назад" href="/chats">
		<ArrowLeftIcon />
	</Button>
	<h1 class="min-w-0 flex-1 truncate text-lg font-semibold">Push-уведомления</h1>
</header>
<Separator />

<main class="flex-1 overflow-y-auto">
	<div class="mx-auto grid max-w-3xl gap-4 p-4 text-sm">
		{#if !push.supported}
			<p class="text-muted-foreground">
				Push-уведомления работают только в приложении для Android.
			</p>
		{:else if !session.canUsePush}
			<p class="text-muted-foreground">
				Сервер не разрешает уведомления через вебхуки. Администратор может включить их параметром
				ENABLE_USER_WEBHOOKS, а обычным пользователям нужно ещё право на вебхуки.
			</p>
		{:else if push.device && distributors.length === 0}
			<p>
				Для доставки нужно приложение с поддержкой UnifiedPush, например ntfy. Установите его,
				откройте один раз и вернитесь сюда.
			</p>
			<Button
				onclick={() =>
					openUrl(DISTRIBUTORS_URL).catch(() => toast.error(`Откройте ${DISTRIBUTORS_URL}`))}
			>
				Список приложений
			</Button>
		{:else if push.device}
			<div class="flex items-center justify-between gap-4">
				<Label for="push">Присылать уведомления</Label>
				<Switch
					id="push"
					disabled={busy}
					bind:checked={
						() => push.enabled,
						(on) => void attempt(() => (on ? enable(distributor) : push.disable()))
					}
				/>
			</div>

			{#if distributors.length > 1}
				<div class="grid gap-2">
					<Label>Приложение доставки</Label>
					<Select.Root
						type="single"
						value={distributor}
						disabled={busy}
						onValueChange={(id) => {
							picked = id;
							if (push.enabled) void attempt(() => enable(id));
						}}
					>
						<Select.Trigger class="w-full">
							{distributors.find((d) => d.id === distributor)?.name ?? distributor}
						</Select.Trigger>
						<Select.Content>
							{#each distributors as d (d.id)}
								<Select.Item value={d.id} label={d.name}>{d.name}</Select.Item>
							{/each}
						</Select.Content>
					</Select.Root>
				</div>
			{/if}

			{#if push.enabled && push.device.error}
				<p class="text-destructive">{failures[push.device.error] ?? push.device.error}</p>
			{:else if push.enabled && !push.device.endpoint}
				<p class="text-muted-foreground">Жду адрес от приложения доставки…</p>
			{/if}

			{#if push.target}
				<Separator />
				<div class="flex items-center justify-between gap-4">
					<div class="grid gap-1">
						<Label for="always">Даже когда я онлайн</Label>
						<p class="text-xs text-muted-foreground">
							Иначе уведомления приходят, только если вы три минуты не были активны ни на одном
							устройстве.
						</p>
					</div>
					<Switch
						id="always"
						disabled={busy}
						bind:checked={
							() => push.target?.delivery === 'always',
							(on) => void attempt(() => push.update({ delivery: on ? 'always' : 'away' }))
						}
					/>
				</div>
				{#each pushEvents as { event, label } (event)}
					<div class="flex items-center justify-between gap-4">
						<Label for={event}>{label}</Label>
						<Switch
							id={event}
							disabled={busy}
							bind:checked={
								() => push.target?.events.includes(event) ?? false,
								() => void attempt(() => toggleEvent(event))
							}
						/>
					</div>
				{/each}
				<Button variant="outline" disabled={busy} onclick={() => attempt(test)}>
					Отправить тестовое
				</Button>
			{/if}

			<p class="text-xs text-muted-foreground">
				Начало ответа проходит через сервер приложения доставки (у ntfy это ntfy.sh или ваш
				собственный) без сквозного шифрования.
			</p>
		{/if}
		{#if push.error}
			<p class="text-destructive">{push.error}</p>
		{/if}
	</div>
</main>
