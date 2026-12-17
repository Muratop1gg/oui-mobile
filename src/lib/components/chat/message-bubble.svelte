<script lang="ts">
	import type { Message } from '#lib/api/types.js';
	import Markdown from './markdown.svelte';

	let { message }: { message: Message } = $props();

	const errorText = $derived(
		typeof message.error === 'object' && message.error ? message.error.content : null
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
	<div class="flex flex-col gap-1">
		{#if message.model}
			<span class="text-xs text-muted-foreground">{message.model}</span>
		{/if}
		{#if message.content}
			<Markdown content={message.content} />
		{:else if !message.done && !message.error}
			<span class="animate-pulse text-sm text-muted-foreground">Думаю…</span>
		{/if}
		{#if message.error}
			<p class="text-sm text-destructive">{errorText ?? 'Ошибка при генерации ответа'}</p>
		{/if}
	</div>
{/if}
