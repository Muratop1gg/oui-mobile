<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import LoaderIcon from '@lucide/svelte/icons/loader-circle';
	import WrenchIcon from '@lucide/svelte/icons/wrench';
	import XIcon from '@lucide/svelte/icons/x';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import type { FunctionCallItem, FunctionCallOutputItem } from '#lib/api/types.js';
	import { callOutputText, isAwaitingUser } from '#lib/chat.js';

	let {
		call,
		result,
		busy = false,
		onresolve
	}: {
		call: FunctionCallItem;
		result?: FunctionCallOutputItem;
		busy?: boolean;
		onresolve?: (action: 'approve' | 'reject') => void;
	} = $props();

	let open = $state(false);
	const waiting = $derived(isAwaitingUser(call) && !result);

	const args = $derived.by(() => {
		try {
			const parsed = JSON.parse(call.arguments || '{}');
			return Object.keys(parsed).length ? JSON.stringify(parsed, null, 2) : '';
		} catch {
			return call.arguments ?? '';
		}
	});

	const status = $derived.by(() => {
		if (waiting) return { label: 'Ждёт подтверждения', variant: 'default' as const };
		switch (call.status) {
			case 'completed':
				return { label: 'Готово', variant: 'secondary' as const };
			case 'rejected':
				return { label: 'Отклонено', variant: 'outline' as const };
			case 'failed':
				return { label: 'Ошибка', variant: 'destructive' as const };
			default:
				return { label: 'Выполняется', variant: 'secondary' as const };
		}
	});
</script>

<div class="rounded-lg border text-sm {waiting ? 'border-primary' : ''}">
	<button
		type="button"
		class="flex w-full items-center gap-2 px-3 py-2 text-left"
		onclick={() => (open = !open)}
	>
		<ChevronRightIcon class="size-4 shrink-0 transition-transform {open ? 'rotate-90' : ''}" />
		<WrenchIcon class="size-4 shrink-0 text-muted-foreground" />
		<span class="min-w-0 flex-1 truncate font-mono text-xs">{call.name}</span>
		{#if call.status === 'in_progress' || call.status === 'queued'}
			<LoaderIcon class="size-4 animate-spin text-muted-foreground" />
		{/if}
		<Badge variant={status.variant}>{status.label}</Badge>
	</button>

	{#if open}
		<div class="grid gap-2 border-t px-3 py-2">
			{#if args}
				<div>
					<p class="mb-1 text-xs text-muted-foreground">Аргументы</p>
					<pre class="max-h-48 overflow-auto rounded bg-muted p-2 text-xs">{args}</pre>
				</div>
			{/if}
			{#if result}
				<div>
					<p class="mb-1 text-xs text-muted-foreground">Результат</p>
					<pre
						class="max-h-48 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap">{callOutputText(
							result
						)}</pre>
				</div>
			{/if}
		</div>
	{/if}

	{#if waiting && onresolve}
		<div class="flex gap-2 border-t px-3 py-2">
			<Button size="sm" class="flex-1" disabled={busy} onclick={() => onresolve('approve')}>
				<CheckIcon /> Разрешить
			</Button>
			<Button
				size="sm"
				variant="outline"
				class="flex-1"
				disabled={busy}
				onclick={() => onresolve('reject')}
			>
				<XIcon /> Отклонить
			</Button>
		</div>
	{/if}
</div>
