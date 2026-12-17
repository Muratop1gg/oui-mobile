<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import BellIcon from '@lucide/svelte/icons/bell';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Separator } from '#lib/components/ui/separator/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { ApiError } from '#lib/api/client.js';
	import type { InboxItem } from '#lib/api/types.js';
	import { session } from '#lib/session.svelte.js';

	let items = $state<InboxItem[] | null>(null);
	let nextCursor = $state<string | null>(null);
	let loadingMore = $state(false);
	/** The server answered 404: the notifications feature is off there. */
	let serverDisabled = $state(false);

	// The server emits "notifications:changed" for our own openInbox() call, so ignore
	// the event while this page has a request in flight and for 1 second after it ends.
	let inflight = 0;
	let quietUntil = 0;

	async function withQuiet<T>(fn: () => Promise<T>): Promise<T> {
		inflight++;
		try {
			return await fn();
		} finally {
			inflight--;
			quietUntil = Date.now() + 1000;
		}
	}

	const descriptions: Record<string, string> = {
		'comment.created': 'Новый комментарий',
		'comment.replied': 'Ответ на комментарий',
		'comment.mentioned': 'Вас упомянули в комментарии',
		'channel.mentioned': 'Вас упомянули в канале',
		'channel.replied': 'Ответ в канале',
		'chat.mentioned': 'Упоминание в чате',
		'calendar.alert_triggered': 'Напоминание календаря',
		'automation.run_failed': 'Задача завершилась с ошибкой',
		'task.assigned': 'Вам назначена задача',
		'system.announcement': 'Объявление'
	};

	/** Human description of an event type; the actor's name is appended when known. */
	function describe(item: InboxItem): string {
		const base = descriptions[item.event_type] ?? item.event_type;
		let actor = item.actor?.name?.trim() || '';
		if (!actor && item.event_type === 'chat.mentioned') {
			const name = item.data?.model_name;
			if (typeof name === 'string') actor = name.trim();
		}
		return actor ? `${base} · ${actor}` : base;
	}

	/** The announcement text lives in data.message, not in preview. */
	function previewOf(item: InboxItem): string {
		if (item.event_type === 'system.announcement') {
			const message = item.data?.message;
			if (typeof message === 'string') return message;
		}
		return item.preview ?? '';
	}

	function isUnread(item: InboxItem): boolean {
		return Boolean(item.is_new) || item.read_at === null;
	}

	/** created_at is epoch nanoseconds as a string; Date wants milliseconds. */
	function when(createdAt: string): string {
		return new Date(Number(createdAt) / 1e6).toLocaleString([], {
			dateStyle: 'short',
			timeStyle: 'short'
		});
	}

	/** Marks everything as seen and shows the first page. */
	async function load() {
		const client = session.client;
		if (!client) {
			items = [];
			return;
		}
		try {
			const page = await withQuiet(() => client.openInbox());
			items = page.items ?? [];
			nextCursor = page.next_cursor ?? null;
		} catch (err) {
			if (err instanceof ApiError && err.status === 404) serverDisabled = true;
			else toast.error(err instanceof Error ? err.message : String(err));
			items = [];
		}
	}

	/** Reloads the first page after a push event and merges new items on top. */
	async function reload() {
		const client = session.client;
		if (!client) return;
		try {
			const page = await withQuiet(() => client.getInbox());
			const known = new Set((items ?? []).map((item) => item.id));
			const fresh = (page.items ?? []).filter((item) => !known.has(item.id));
			// Keep the cursor of the last page the user loaded.
			if (!items?.length) nextCursor = page.next_cursor ?? null;
			items = [...fresh, ...(items ?? [])];
		} catch (err) {
			toast.error(err instanceof Error ? err.message : String(err));
		}
	}

	async function loadMore() {
		const client = session.client;
		if (!client || loadingMore || nextCursor === null) return;
		loadingMore = true;
		try {
			const page = await withQuiet(() => client.getInbox(nextCursor));
			const known = new Set((items ?? []).map((item) => item.id));
			const fresh = (page.items ?? []).filter((item) => !known.has(item.id));
			items = [...(items ?? []), ...fresh];
			nextCursor = page.next_cursor ?? null;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : String(err));
		} finally {
			loadingMore = false;
		}
	}

	async function openItem(item: InboxItem) {
		// Optimistic read state; a failed PATCH is ignored.
		item.is_new = false;
		item.read_at = String(BigInt(Date.now()) * 1_000_000n);
		const client = session.client;
		if (client) void withQuiet(() => client.markInboxRead(item.id)).catch(() => {});
		const { resource_type: type, resource_id: id } = item;
		if (type === 'chat' && id) await goto(`/chat/${id}`);
		else if (type === 'automation' && id) await goto(`/automations/${id}`);
		// Other resource types have no screen in the app: only mark as read.
	}

	onMount(load);

	$effect(() =>
		session.onEvent((e) => {
			if (e.data?.type !== 'notifications:changed') return;
			if (inflight > 0 || Date.now() < quietUntil) return;
			void reload();
		})
	);
</script>

<header class="flex items-center gap-2 px-2 py-2">
	<Button size="icon" variant="ghost" aria-label="Назад" href="/chats">
		<ArrowLeftIcon />
	</Button>
	<div class="min-w-0 flex-1">
		<h1 class="truncate text-lg font-semibold">Уведомления</h1>
	</div>
</header>
<Separator />

<main class="flex-1 overflow-y-auto">
	{#if items === null}
		<div class="grid gap-3 p-4">
			{#each Array(6) as _, i (i)}
				<Skeleton class="h-16 w-full" />
			{/each}
		</div>
	{:else if items.length === 0}
		<div class="flex flex-col items-center gap-2 p-10 text-center text-sm text-muted-foreground">
			<BellIcon class="size-8" />
			{serverDisabled ? 'Входящие уведомления выключены на сервере' : 'Уведомлений пока нет'}
		</div>
	{:else}
		<ul>
			{#each items as item (item.id)}
				<li>
					<button
						type="button"
						class="flex w-full flex-col gap-0.5 px-4 py-3 text-left hover:bg-accent"
						onclick={() => void openItem(item)}
					>
						<span class="flex items-center gap-2">
							{#if isUnread(item)}
								<span class="size-2 shrink-0 rounded-full bg-primary" aria-hidden="true"></span>
							{:else}
								<span class="size-2 shrink-0" aria-hidden="true"></span>
							{/if}
							<span class="truncate text-sm {isUnread(item) ? 'font-medium' : ''}">
								{item.title?.trim() || describe(item)}
							</span>
						</span>
						<span class="text-xs text-muted-foreground">{describe(item)}</span>
						{#if previewOf(item)}
							<span class="line-clamp-2 text-xs text-muted-foreground">
								{previewOf(item)}
							</span>
						{/if}
						<span class="text-xs text-muted-foreground">{when(item.created_at)}</span>
					</button>
				</li>
			{/each}
		</ul>
		{#if nextCursor !== null}
			<div class="flex justify-center p-4">
				<Button variant="outline" disabled={loadingMore} onclick={() => void loadMore()}>
					Показать ещё
				</Button>
			</div>
		{/if}
	{/if}
</main>
