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
	import type {
		ChatEvent,
		ChatHistory,
		Machine,
		Model,
		ResolveToolCall,
		ToolApprovalMode
	} from '#lib/api/types.js';
	import { storage } from '#lib/platform.js';
	import { activeBranch, applyChatEvent } from '#lib/chat.js';
	import { session } from '#lib/session.svelte.js';

	let chatId = $state<string | null>(null);
	let title = $state('Новый чат');
	let history = $state<ChatHistory>({ messages: {}, currentId: null });
	let models = $state<Model[]>([]);
	let model = $state('');
	let input = $state('');
	let sending = $state(false);
	let scroller = $state<HTMLElement | null>(null);
	let machines = $state<Machine[]>([]);
	/** '' = no machine: the agent works only on the server. */
	let machineId = $state('');
	let approvalMode = $state<ToolApprovalMode>('ask');
	let resolving = $state(false);

	const MACHINE_KEY = 'machine';
	const APPROVAL_KEY = 'toolApprovalMode';
	const approvalLabels: Record<ToolApprovalMode, string> = {
		ask: 'Спрашивать',
		full: 'Полный доступ',
		auto: 'Авто'
	};
	const approvalModes = $derived<ToolApprovalMode[]>(
		session.features.enable_tool_permissions_auto ? ['ask', 'auto', 'full'] : ['ask', 'full']
	);

	const messages = $derived(activeBranch(history));
	const generating = $derived(messages.some((m) => m.role === 'assistant' && !m.done && !m.error));

	async function load(id: string, force = false) {
		const client = session.client;
		if (!client) return;
		// After the first message of a new chat the URL changes to its id; keep the
		// local, already streaming copy instead of reloading a half-saved one.
		if (!force && id !== 'new' && id === chatId) return;
		try {
			[models, machines] = await Promise.all([
				client.getModels(),
				client.getMachines().catch(() => [])
			]);
			const savedMachine = await storage.get<string>(MACHINE_KEY);
			machineId = machines.some((m) => m.id === savedMachine) ? (savedMachine ?? '') : '';
			approvalMode = (await storage.get<ToolApprovalMode>(APPROVAL_KEY)) ?? 'ask';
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
				if (chat.chat.params?.tool_approval_mode)
					approvalMode = chat.chat.params.tool_approval_mode;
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
			if (type === 'chat:title' && typeof data === 'string') {
				title = data;
			} else if (applyChatEvent(msg, type, data ?? {})) {
				void scrollToBottom();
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
				sessionId: socketId,
				machineId: machineId || null,
				toolApprovalMode: session.features.enable_tool_permissions ? approvalMode : undefined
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

	/** Approve, reject or answer a tool call; the server then continues the reply. */
	async function resolve(messageId: string, body: ResolveToolCall) {
		const client = session.client;
		if (!client || !chatId || resolving) return;
		resolving = true;
		try {
			await client.resolveToolCall(chatId, messageId, body);
			const msg = history.messages[messageId];
			const call = msg?.output?.find(
				(o) => o.type === 'function_call' && o.call_id === body.call_id
			);
			if (call) call.status = body.action === 'reject' ? 'rejected' : 'queued';
			if (msg) msg.done = false;
		} catch (err) {
			toast.error(err instanceof Error ? err.message : String(err));
			// The call may have been resolved elsewhere (e.g. on the PC): reload the chat.
			await load(chatId, true);
		} finally {
			resolving = false;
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
{#if machines.length || session.features.enable_tool_permissions}
	<div class="flex gap-2 px-2 pb-2">
		{#if machines.length}
			<Select.Root
				type="single"
				bind:value={machineId}
				onValueChange={(v) => void storage.set(MACHINE_KEY, v || null)}
			>
				<Select.Trigger size="sm" class="min-w-0 flex-1">
					<span class="truncate">
						{machines.find((m) => m.id === machineId)?.name ?? 'Без машины'}
					</span>
				</Select.Trigger>
				<Select.Content>
					<Select.Item value="" label="Без машины">Без машины</Select.Item>
					{#each machines as m (m.id)}
						<Select.Item value={m.id} label={m.name}>{m.name}</Select.Item>
					{/each}
				</Select.Content>
			</Select.Root>
		{/if}
		{#if session.features.enable_tool_permissions}
			<Select.Root
				type="single"
				bind:value={approvalMode}
				onValueChange={(v) => void storage.set(APPROVAL_KEY, v)}
			>
				<Select.Trigger size="sm" class="min-w-0 flex-1">
					<span class="truncate">{approvalLabels[approvalMode]}</span>
				</Select.Trigger>
				<Select.Content>
					{#each approvalModes as mode (mode)}
						<Select.Item value={mode} label={approvalLabels[mode]}>
							{approvalLabels[mode]}
						</Select.Item>
					{/each}
				</Select.Content>
			</Select.Root>
		{/if}
	</div>
{/if}
<Separator />

<main bind:this={scroller} class="flex-1 overflow-y-auto">
	<div class="mx-auto flex max-w-3xl flex-col gap-4 p-4">
		{#each messages as message (message.id)}
			<MessageBubble
				{message}
				busy={resolving}
				onresolve={(body: ResolveToolCall) => resolve(message.id, body)}
			/>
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
