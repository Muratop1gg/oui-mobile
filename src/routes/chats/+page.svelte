<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import BellIcon from '@lucide/svelte/icons/bell';
	import BellRingIcon from '@lucide/svelte/icons/bell-ring';
	import CalendarClockIcon from '@lucide/svelte/icons/calendar-clock';
	import EllipsisVerticalIcon from '@lucide/svelte/icons/ellipsis-vertical';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import LogOutIcon from '@lucide/svelte/icons/log-out';
	import MessageSquareIcon from '@lucide/svelte/icons/message-square';
	import { goto } from '$app/navigation';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
	import { Separator } from '#lib/components/ui/separator/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import type { ChatListItem } from '#lib/api/types.js';
	import { push } from '#lib/push.svelte.js';
	import { session } from '#lib/session.svelte.js';

	let chats = $state<ChatListItem[] | null>(null);

	async function load() {
		try {
			chats = (await session.client?.getChats()) ?? [];
		} catch (err) {
			toast.error(err instanceof Error ? err.message : String(err));
			chats = [];
		}
	}

	onMount(load);

	let unseen = $state(0);

	async function loadUnseen() {
		unseen = (await session.client?.getInboxCount().catch(() => 0)) ?? 0;
	}

	$effect(() => {
		if (session.canUseInbox) void loadUnseen();
	});

	// Keep the list fresh: new chats, titles, running replies and pending approvals.
	$effect(() =>
		session.onEvent((e) => {
			const type = e.data?.type;
			if (type === 'chat:list' || type === 'chat:title') void load();
			else if (type === 'notifications:changed') void loadUnseen();
			else if (type === 'chat:active' && chats) {
				const chat = chats.find((c) => c.id === e.chat_id);
				if (!chat) return void load();
				chat.active = Boolean(e.data.data?.active);
				chat.pending_approval = Boolean(e.data.data?.pending_approval);
			}
		})
	);

	function when(ts: number) {
		return new Date(ts * 1000).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
	}
</script>

<header class="flex items-center gap-2 px-4 py-3">
	<div class="min-w-0 flex-1">
		<h1 class="truncate text-lg font-semibold">Чаты</h1>
		<p class="truncate text-xs text-muted-foreground">
			{session.user?.name} · {session.connected ? 'онлайн' : 'нет соединения'}
		</p>
	</div>
	{#if session.canUseInbox}
		<Button
			size="icon"
			variant="ghost"
			class="relative"
			aria-label={unseen ? `Уведомления, новых: ${unseen}` : 'Уведомления'}
			href="/inbox"
		>
			<BellIcon />
			{#if unseen}
				<Badge class="absolute -top-0.5 -right-0.5 h-4 min-w-4 px-1 text-[10px]">
					{unseen > 99 ? '99+' : unseen}
				</Badge>
			{/if}
		</Button>
	{/if}
	<DropdownMenu.Root>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<Button {...props} size="icon" variant="ghost" aria-label="Меню">
					<EllipsisVerticalIcon />
				</Button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="end" class="w-56">
			{#if session.canUseAutomations}
				<DropdownMenu.Item onSelect={() => void goto('/automations')}>
					<CalendarClockIcon /> Задачи по расписанию
				</DropdownMenu.Item>
			{/if}
			{#if push.supported && session.canUsePush}
				<DropdownMenu.Item onSelect={() => void goto('/settings/notifications')}>
					<BellRingIcon /> Push-уведомления
				</DropdownMenu.Item>
			{/if}
			{#if session.canUseAutomations || (push.supported && session.canUsePush)}
				<DropdownMenu.Separator />
			{/if}
			<DropdownMenu.Item onSelect={() => session.signOut()}>
				<LogOutIcon /> Выйти
			</DropdownMenu.Item>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
	<Button size="icon" aria-label="Новый чат" href="/chat/new">
		<PlusIcon />
	</Button>
</header>
<Separator />

<main class="flex-1 overflow-y-auto">
	{#if chats === null}
		<div class="grid gap-3 p-4">
			{#each Array(6) as _, i (i)}
				<Skeleton class="h-12 w-full" />
			{/each}
		</div>
	{:else if chats.length === 0}
		<div class="flex flex-col items-center gap-2 p-10 text-center text-sm text-muted-foreground">
			<MessageSquareIcon class="size-8" />
			Чатов пока нет. Начните новый.
		</div>
	{:else}
		<ul>
			{#each chats as chat (chat.id)}
				<li>
					<a href="/chat/{chat.id}" class="flex flex-col px-4 py-3 hover:bg-accent">
						<span class="truncate text-sm font-medium">{chat.title || 'Без названия'}</span>
						<span class="text-xs text-muted-foreground">{when(chat.updated_at)}</span>
					</a>
				</li>
			{/each}
		</ul>
	{/if}
</main>
