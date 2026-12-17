<script lang="ts">
	import type {
		AskUserAnswer,
		FunctionCallOutputItem,
		Message,
		ResolveToolCall
	} from '#lib/api/types.js';
	import { isFunctionCall, isFunctionCallOutput, isOutputMessage, messageText } from '#lib/chat.js';
	import AskUserCard from './ask-user-card.svelte';
	import Markdown from './markdown.svelte';
	import ToolCallCard from './tool-call-card.svelte';

	let {
		message,
		busy = false,
		onresolve
	}: {
		message: Message;
		busy?: boolean;
		onresolve?: (body: ResolveToolCall) => void;
	} = $props();

	const errorText = $derived(
		typeof message.error === 'object' && message.error ? message.error.content : null
	);

	/** Tool results by call id, shown inside their call's card. */
	const results = $derived(
		new Map(
			(message.output ?? [])
				.filter(isFunctionCallOutput)
				.map((o): [string, FunctionCallOutputItem] => [o.call_id, o])
		)
	);

	/** Render from `output` once it has a tool call or any text; otherwise fall back to `content`. */
	const hasOutput = $derived(
		(message.output ?? []).some((o) => isFunctionCall(o) || (isOutputMessage(o) && messageText(o)))
	);
</script>

{#if message.role === 'user'}
	<div class="flex justify-end">
		<div
			class="max-w-[85%] rounded-2xl bg-secondary px-4 py-2 text-sm whitespace-pre-wrap text-secondary-foreground"
		>
			{message.content}
		</div>
	</div>
{:else}
	<div class="flex flex-col gap-2">
		{#if message.model}
			<span class="text-xs text-muted-foreground">{message.model}</span>
		{/if}

		{#if hasOutput}
			{#each message.output ?? [] as item, i (item.id ?? i)}
				{#if isOutputMessage(item)}
					{@const text = messageText(item)}
					{#if text}
						<Markdown content={text} />
					{/if}
				{:else if isFunctionCall(item) && item.name === 'ask_user'}
					<AskUserCard
						call={item}
						result={results.get(item.call_id)}
						{busy}
						onanswer={(answers: Record<string, AskUserAnswer>) =>
							onresolve?.({ call_id: item.call_id, action: 'answer', answers })}
						oncancel={() => onresolve?.({ call_id: item.call_id, action: 'reject' })}
					/>
				{:else if isFunctionCall(item)}
					<ToolCallCard
						call={item}
						result={results.get(item.call_id)}
						{busy}
						onresolve={(action) => onresolve?.({ call_id: item.call_id, action })}
					/>
				{/if}
			{/each}
		{:else if message.content}
			<Markdown content={message.content} />
		{/if}

		{#if !message.content && !hasOutput && !message.done && !message.error}
			<span class="animate-pulse text-sm text-muted-foreground">Думаю…</span>
		{/if}
		{#if message.error}
			<p class="text-sm text-destructive">{errorText ?? 'Ошибка при генерации ответа'}</p>
		{/if}
	</div>
{/if}
