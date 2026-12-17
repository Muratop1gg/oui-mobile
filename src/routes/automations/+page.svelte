<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import CalendarClockIcon from '@lucide/svelte/icons/calendar-clock';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Separator } from '#lib/components/ui/separator/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Switch } from '#lib/components/ui/switch/index.js';
	import type { Automation } from '#lib/api/types.js';
	import { describeRrule, formatNs } from '#lib/schedule.js';
	import { session } from '#lib/session.svelte.js';

	let items = $state<Automation[] | null>(null);
	let total = $state(0);
	let page = 1;
	let loadingMore = $state(false);
	/** Ids whose toggle request is running. */
	let toggling = $state<string[]>([]);

	function fail(err: unknown) {
		toast.error(err instanceof Error ? err.message : String(err));
	}

	async function load() {
		try {
			const res = await session.client?.getAutomations();
			items = res?.items ?? [];
			total = res?.total ?? 0;
			page = 1;
		} catch (err) {
			fail(err);
			items ??= [];
		}
	}

	async function more() {
		if (!session.client || !items) return;
		loadingMore = true;
		try {
			const res = await session.client.getAutomations(page + 1);
			page += 1;
			total = res.total;
			const known = new Set(items.map((a) => a.id));
			items.push(...res.items.filter((a) => !known.has(a.id)));
		} catch (err) {
			fail(err);
		} finally {
			loadingMore = false;
		}
	}

	onMount(load);

	async function toggle(automation: Automation) {
		if (!session.client || toggling.includes(automation.id)) return;
		toggling.push(automation.id);
		try {
			const updated = await session.client.toggleAutomation(automation.id);
			automation.is_active = updated.is_active;
			automation.next_run_at = updated.next_run_at;
		} catch (err) {
			fail(err);
		} finally {
			toggling = toggling.filter((id) => id !== automation.id);
		}
	}

	function schedules(a: Automation) {
		const rules = a.data.triggers.flatMap((t) => (t.type === 'schedule' ? [t.rrule] : []));
		const parts = rules.map(describeRrule);
		if (a.data.triggers.some((t) => t.type === 'webhook')) parts.push('по вебхуку');
		return parts.length ? parts.join(' · ') : describeRrule(null);
	}
</script>

<header class="flex items-center gap-2 px-2 py-2">
	<Button size="icon" variant="ghost" aria-label="Назад" href="/chats">
		<ArrowLeftIcon />
	</Button>
	<h1 class="min-w-0 flex-1 truncate text-lg font-semibold">Задачи по расписанию</h1>
	<Button size="icon" aria-label="Новая задача" href="/automations/new">
		<PlusIcon />
	</Button>
</header>
<Separator />

<main class="flex-1 overflow-y-auto">
	{#if items === null}
		<div class="grid gap-3 p-4">
			{#each Array(4) as _, i (i)}
				<Skeleton class="h-16 w-full" />
			{/each}
		</div>
	{:else if items.length === 0}
		<div class="flex flex-col items-center gap-2 p-10 text-center text-sm text-muted-foreground">
			<CalendarClockIcon class="size-8" />
			Задач пока нет. Агент может сам запускать запрос по расписанию.
		</div>
	{:else}
		<ul>
			{#each items as automation (automation.id)}
				<li class="flex items-center gap-3 pr-4 hover:bg-accent">
					<a href="/automations/{automation.id}" class="flex min-w-0 flex-1 flex-col py-3 pl-4">
						<span class="truncate text-sm font-medium">{automation.name}</span>
						<span class="truncate text-xs text-muted-foreground">{schedules(automation)}</span>
						{#if automation.last_run?.status === 'error'}
							<span class="truncate text-xs text-destructive">
								Ошибка {formatNs(automation.last_run.created_at)}
							</span>
						{:else if automation.is_active && automation.next_run_at}
							<span class="truncate text-xs text-muted-foreground">
								Следующий запуск {formatNs(automation.next_run_at)}
							</span>
						{/if}
					</a>
					<Switch
						aria-label="Включить «{automation.name}»"
						disabled={toggling.includes(automation.id) || automation.write_access === false}
						bind:checked={() => automation.is_active, () => void toggle(automation)}
					/>
				</li>
			{/each}
		</ul>
		{#if items.length < total}
			<div class="p-4">
				<Button variant="outline" class="w-full" disabled={loadingMore} onclick={more}>
					Показать ещё
				</Button>
			</div>
		{/if}
	{/if}
</main>
