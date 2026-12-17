<script lang="ts">
	import MessageCircleQuestionIcon from '@lucide/svelte/icons/message-circle-question';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import type { AskUserAnswer, FunctionCallItem, FunctionCallOutputItem } from '#lib/api/types.js';
	import { askUserQuestions, callOutputText, isAwaitingUser } from '#lib/chat.js';

	let {
		call,
		result,
		busy = false,
		onanswer,
		oncancel
	}: {
		call: FunctionCallItem;
		result?: FunctionCallOutputItem;
		busy?: boolean;
		onanswer?: (answers: Record<string, AskUserAnswer>) => void;
		oncancel?: () => void;
	} = $props();

	const questions = $derived(askUserQuestions(call));
	const waiting = $derived(isAwaitingUser(call) && !result);
	/** Still streaming or queued: nothing to answer yet, nothing answered either. */
	const preparing = $derived(!waiting && !result && call.status !== 'rejected');

	let answers = $state<Record<string, AskUserAnswer>>({});
	let other = $state<Record<string, string>>({});

	function pick(qid: string, index: number, label: string, description: string) {
		answers[qid] = { type: 'option', option_index: index, label, description };
		other[qid] = '';
	}

	function typeOther(qid: string, text: string) {
		other[qid] = text;
		if (text.trim()) answers[qid] = { type: 'other', text: text.trim() };
		else delete answers[qid];
	}

	const complete = $derived(questions.length > 0 && questions.every((q) => answers[q.id]));

	/** Answers already given, read from the tool result. */
	const given = $derived.by((): Record<string, AskUserAnswer> => {
		try {
			return JSON.parse(callOutputText(result) || '{}').answers ?? {};
		} catch {
			return {};
		}
	});

	function label(a: AskUserAnswer | undefined) {
		if (!a) return 'без ответа';
		return a.type === 'option' ? a.label : a.text;
	}
</script>

<div class="grid gap-3 rounded-lg border p-3 text-sm {waiting ? 'border-primary' : ''}">
	<div class="flex items-center gap-2 text-xs text-muted-foreground">
		<MessageCircleQuestionIcon class="size-4" />
		{waiting
			? 'Агент спрашивает'
			: call.status === 'rejected'
				? 'Вопрос отменён'
				: preparing
					? 'Агент готовит вопрос…'
					: 'Вопрос агента'}
	</div>

	{#each questions as q (q.id)}
		<div class="grid gap-2">
			<p class="font-medium">{q.question}</p>
			{#if waiting}
				<div class="grid gap-2">
					{#each q.options as option, i (i)}
						{@const selected =
							answers[q.id]?.type === 'option' &&
							(answers[q.id] as { option_index: number }).option_index === i}
						<button
							type="button"
							class="rounded-md border px-3 py-2 text-left hover:bg-accent {selected
								? 'border-primary bg-accent'
								: ''}"
							onclick={() => pick(q.id, i, option.label, option.description)}
						>
							<span class="block font-medium">
								{option.label}{i === 0 ? ' · рекомендуется' : ''}
							</span>
							<span class="block text-xs text-muted-foreground">{option.description}</span>
						</button>
					{/each}
					{#if q.allow_other}
						<Input
							placeholder="Свой ответ"
							value={other[q.id] ?? ''}
							oninput={(e) => typeOther(q.id, e.currentTarget.value)}
						/>
					{/if}
				</div>
			{:else if result}
				<p class="text-muted-foreground">Ответ: {label(given[q.id])}</p>
			{/if}
		</div>
	{/each}

	{#if waiting}
		<div class="flex gap-2">
			<Button
				size="sm"
				class="flex-1"
				disabled={!complete || busy}
				onclick={() => onanswer?.(answers)}
			>
				Ответить
			</Button>
			<Button size="sm" variant="outline" disabled={busy} onclick={() => oncancel?.()}>
				Отмена
			</Button>
		</div>
	{/if}
</div>
