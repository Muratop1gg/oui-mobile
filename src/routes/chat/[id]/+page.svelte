<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import SendIcon from '@lucide/svelte/icons/send-horizontal';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Select from '#lib/components/ui/select/index.js';
	import { Separator } from '#lib/components/ui/separator/index.js';
	import { Textarea } from '#lib/components/ui/textarea/index.js';
	import MessageBubble from '#lib/components/chat/message-bubble.svelte';
	import type { ChatEvent, ChatHistory, Message, Model } from '#lib/api/types.js';
	import { activeBranch } from '#lib/chat.js';
	import { session } from '#lib/session.svelte.js';

	let chatId = $state<string | null>(null);
	let title = $state('Новый чат');
	let history = $state<ChatHistory>({ messages: {}, currentId: null });
	let models = $state<Model[]>([]);
	let model = $state('');
	let input = $state('');
	let sending = $state(false);
	let scroller = $state<HTMLElement | null>(null);

	const messages = $derived(activeBranch(history));
	const generating = $derived(messages.some((m) => m.role === 'assistant' && !m.done && !m.error));

	async function load(id: string) {
		const client = session.client;
		if (!client) return;
		try {
			models = await client.getModels();
			if (id === 'new') {
				chatId = null;
				title = 'Новый чат';
				history = { messages: {}, currentId: null };
				model = models[0]?.id ?? '';
			} else {
				const chat = await client.getChat(id);
				chatId = chat.id;
				title = chat.title || chat.chat.title || 'Без названия';
				history = chat.chat.history ?? { messages: {}, currentId: null };
				model = chat.chat.models?.[0] ?? models[0]?.id ?? '';
				session.joinChat(chat.id);
			}
			await scrollToBottom();
		} catch (err) {
			toast.error(err instanceof Error ? err.message : String(err));
		}
	}

	$effect(() => {
		void load(page.params.id ?? 'new');
	});

	async function scrollToBottom() {
		await tick();
		scroller?.scrollTo({ top: scroller.scrollHeight });
	}

	// Streamed replies from the server.
	$effect(() =>
		session.onEvent((e: ChatEvent) => {
			const msg = history.messages[e.message_id];
			if (!msg) return;
			if (chatId && e.chat_id && e.chat_id !== chatId) return;
			const { type, data } = e.data ?? {};
			if (type === 'chat:completion') {
				if (typeof data.content === 'string') {
					msg.content = data.content;
				} else if (Array.isArray(data.choices)) {
					const delta = (data.choices[0] as { delta?: { content?: string } })?.delta?.content;
					if (delta) msg.content += delta;
				}
				if (data.error) msg.error = data.error as Message['error'];
				if (data.done) msg.done = true;
				void scrollToBottom();
			} else if (type === 'chat:message:error') {
				msg.error = (data.error as Message['error']) ?? true;
			} else if (type === 'chat:title' && typeof data === 'string') {
				title = data;
			}
		})
	);

	async function send(e?: Event) {
		e?.preventDefault();
		const content = input.trim();
		const client = session.client;
		if (!content || !client || !model || sending) return;
		const socketId = session.socketId;
		if (!socketId) {
			toast.error('Нет соединения с сервером');
			return;
		}

		const parentId = history.currentId;
		const userId = crypto.randomUUID();
		const assistantId = crypto.randomUUID();
		const now = Math.floor(Date.now() / 1000);

		history.messages[userId] = {
			id: userId,
			parentId,
			childrenIds: [assistantId],
			role: 'user',
			content,
			timestamp: now
		};
		history.messages[assistantId] = {
			id: assistantId,
			parentId: userId,
			childrenIds: [],
			role: 'assistant',
			content: '',
			model,
			done: false,
			timestamp: now
		};
		if (parentId) history.messages[parentId]?.childrenIds.push(userId);
		history.currentId = assistantId;
		input = '';
		sending = true;
		void scrollToBottom();

		try {
			const res = await client.sendMessage({
				model,
				chatId,
				parentId,
				userMessageId: userId,
				assistantMessageId: assistantId,
				content,
				sessionId: socketId
			});
			if (!chatId && res?.chat_id) {
				chatId = res.chat_id;
				session.joinChat(res.chat_id);
				await goto(`/chat/${res.chat_id}`, { replaceState: true });
			}
		} catch (err) {
			history.messages[assistantId].error = {
				content: err instanceof Error ? err.message : String(err)
			};
		} finally {
			sending = false;
		}
	}

	function onKeydown(e: KeyboardEvent) {
		// Enter sends on hardware keyboards; on phones the button is used.
		if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) void send(e);
	}
</script>

<header class="flex items-center gap-2 px-2 py-2">
	<Button size="icon" variant="ghost" aria-label="Назад" href="/chats">
		<ArrowLeftIcon />
	</Button>
	<div class="min-w-0 flex-1">
		<h1 class="truncate text-sm font-semibold">{title}</h1>
	</div>
	<Select.Root type="single" bind:value={model}>
		<Select.Trigger class="max-w-[50%]" size="sm">
			<span class="truncate">{models.find((m) => m.id === model)?.name ?? 'Модель'}</span>
		</Select.Trigger>
		<Select.Content>
			{#each models as m (m.id)}
				<Select.Item value={m.id} label={m.name}>{m.name}</Select.Item>
			{/each}
		</Select.Content>
	</Select.Root>
</header>
<Separator />

<main bind:this={scroller} class="flex-1 overflow-y-auto">
	<div class="mx-auto flex max-w-3xl flex-col gap-4 p-4">
		{#each messages as message (message.id)}
			<MessageBubble {message} />
		{/each}
	</div>
</main>

<form class="flex items-end gap-2 border-t p-2" onsubmit={send}>
	<Textarea
		bind:value={input}
		onkeydown={onKeydown}
		placeholder="Сообщение"
		rows={1}
		class="max-h-40 min-h-10 flex-1 resize-none"
	/>
	<Button
		type="submit"
		size="icon"
		aria-label="Отправить"
		disabled={!input.trim() || sending || generating}
	>
		<SendIcon />
	</Button>
</form>
