<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import PlayIcon from '@lucide/svelte/icons/play';
	import Trash2Icon from '@lucide/svelte/icons/trash-2';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as Select from '#lib/components/ui/select/index.js';
	import { Separator } from '#lib/components/ui/separator/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import { Switch } from '#lib/components/ui/switch/index.js';
	import { Textarea } from '#lib/components/ui/textarea/index.js';
	import type {
		Automation,
		AutomationForm,
		AutomationRun,
		AutomationTrigger,
		Machine,
		Model
	} from '#lib/api/types.js';
	import {
		buildRrule,
		defaultSchedule,
		formatNs,
		parseRrule,
		scheduleError,
		scheduleLabels,
		weekdays,
		type Schedule,
		type ScheduleKind
	} from '#lib/schedule.js';
	import { session } from '#lib/session.svelte.js';

	const RUNS_PAGE = 20;
	const kinds = Object.keys(scheduleLabels) as ScheduleKind[];

	/** The saved automation; null while loading and for a new one. */
	let automation = $state.raw<Automation | null>(null);
	let loading = $state(true);
	let busy = $state(false);
	let confirmDelete = $state(false);

	let name = $state('');
	let prompt = $state('');
	let model = $state('');
	let machineId = $state('');
	let active = $state(true);
	let schedule = $state<Schedule>(defaultSchedule());
	/** Schedule as loaded: an untouched one is sent back exactly as it was. */
	let loadedSchedule = '';

	let models = $state<Model[]>([]);
	let machines = $state<Machine[]>([]);
	let runs = $state<AutomationRun[]>([]);
	let moreRuns = $state(false);

	const isNew = $derived(page.params.id === 'new');
	const isOwner = $derived(isNew || automation?.user_id === session.user?.id);
	const canWrite = $derived(isNew || automation?.write_access !== false);
	const isCode = $derived(automation?.data.action.type === 'code');
	const otherSchedules = $derived(
		Math.max(0, (automation?.data.triggers.filter((t) => t.type === 'schedule').length ?? 0) - 1)
	);
	const problem = $derived.by(() => {
		if (!name.trim()) return 'Введите название';
		if (!isCode && !prompt.trim()) return 'Введите запрос';
		if (!model) return 'Выберите модель';
		if (JSON.stringify(schedule) === loadedSchedule) return null;
		return scheduleError(schedule);
	});

	function fail(err: unknown) {
		toast.error(err instanceof Error ? err.message : String(err));
	}

	function fill(a: Automation) {
		automation = a;
		name = a.name;
		prompt = a.data.action.prompt ?? a.data.action.code ?? '';
		model = a.data.action.model_id;
		machineId = a.data.action.machine?.server_id ?? '';
		active = a.is_active;
		const first = a.data.triggers.find((t) => t.type === 'schedule');
		schedule = parseRrule(first?.type === 'schedule' ? first.rrule : null);
		loadedSchedule = JSON.stringify(schedule);
	}

	async function load(id: string) {
		const client = session.client;
		if (!client) return;
		loading = true;
		confirmDelete = false;
		automation = null;
		runs = [];
		try {
			[models, machines] = await Promise.all([
				client.getModels(),
				client.getMachines().catch(() => [])
			]);
			if (id === 'new') {
				name = '';
				prompt = '';
				model = models[0]?.id ?? '';
				machineId = '';
				active = true;
				schedule = defaultSchedule();
				loadedSchedule = '';
			} else {
				fill(await client.getAutomation(id));
				await loadRuns();
			}
		} catch (err) {
			fail(err);
			if (id !== 'new') await goto('/automations', { replaceState: true });
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		void load(page.params.id ?? 'new');
	});

	async function loadRuns(append = false) {
		if (!session.client || !automation) return;
		const next = await session.client.getAutomationRuns(
			automation.id,
			append ? runs.length : 0,
			RUNS_PAGE
		);
		runs = append ? [...runs, ...next] : next;
		moreRuns = next.length === RUNS_PAGE;
	}

	function triggers(): AutomationTrigger[] {
		const old = automation?.data.triggers ?? [];
		if (automation && JSON.stringify(schedule) === loadedSchedule) return old;
		const rrule = buildRrule(schedule);
		const edited: AutomationTrigger[] = rrule ? [{ type: 'schedule', rrule }] : [];
		const index = old.findIndex((t) => t.type === 'schedule');
		return index < 0 ? [...edited, ...old] : old.toSpliced(index, 1, ...edited);
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		const client = session.client;
		if (!client || busy || problem) return;
		busy = true;
		try {
			const action = automation?.data.action;
			const form: AutomationForm = {
				name: name.trim(),
				folder_id: automation?.folder_id ?? null,
				data: {
					triggers: triggers(),
					action: {
						...(action ?? { type: 'prompt' }),
						...(isCode ? {} : { prompt: prompt.trim() }),
						model_id: model,
						machine: machineId
							? machineId === action?.machine?.server_id
								? action.machine
								: { server_id: machineId }
							: null
					}
				},
				meta: automation?.meta ?? null,
				is_active: active,
				expires_at: automation?.expires_at ?? null
			};
			if (automation) {
				fill(await client.updateAutomation(automation.id, form));
				toast.success('Сохранено');
			} else {
				const created = await client.createAutomation(form);
				toast.success('Задача создана');
				await goto(`/automations/${created.id}`, { replaceState: true });
			}
		} catch (err) {
			fail(err);
		} finally {
			busy = false;
		}
	}

	/** Runs finish in the background: look for the new entry for a while. */
	async function runNow() {
		const client = session.client;
		if (!client || !automation || busy) return;
		busy = true;
		const id = automation.id;
		const before = runs[0]?.id;
		try {
			await client.runAutomation(id);
			toast.success('Задача запущена');
		} catch (err) {
			fail(err);
			return;
		} finally {
			busy = false;
		}
		for (const delay of [3000, 5000, 10000, 20000, 30000, 60000]) {
			await new Promise((resolve) => setTimeout(resolve, delay));
			if (page.params.id !== id) return;
			await loadRuns().catch(() => {});
			if (runs[0]?.id !== before) return;
		}
	}

	async function remove() {
		if (!confirmDelete) {
			confirmDelete = true;
			return;
		}
		if (!session.client || !automation) return;
		busy = true;
		try {
			await session.client.deleteAutomation(automation.id);
			await goto('/automations', { replaceState: true });
		} catch (err) {
			fail(err);
		} finally {
			busy = false;
		}
	}

	function toggleDay(code: string) {
		schedule.days = schedule.days.includes(code)
			? schedule.days.filter((d) => d !== code)
			: [...schedule.days, code];
	}
</script>

<header class="flex items-center gap-2 px-2 py-2">
	<Button size="icon" variant="ghost" aria-label="Назад" href="/automations">
		<ArrowLeftIcon />
	</Button>
	<h1 class="min-w-0 flex-1 truncate text-sm font-semibold">
		{isNew ? 'Новая задача' : (automation?.name ?? 'Задача')}
	</h1>
	{#if automation && canWrite}
		<Button size="sm" variant="outline" disabled={busy} onclick={runNow}>
			<PlayIcon /> Запустить
		</Button>
	{/if}
</header>
<Separator />

<main class="flex-1 overflow-y-auto">
	{#if loading}
		<div class="grid gap-3 p-4">
			{#each Array(5) as _, i (i)}
				<Skeleton class="h-12 w-full" />
			{/each}
		</div>
	{:else}
		<form class="mx-auto grid max-w-3xl gap-4 p-4" onsubmit={save}>
			<div class="grid gap-2">
				<Label for="name">Название</Label>
				<Input id="name" bind:value={name} disabled={!canWrite} placeholder="Утренняя сводка" />
			</div>

			<div class="grid gap-2">
				<Label for="prompt">{isCode ? 'Код (меняется в веб-версии)' : 'Запрос'}</Label>
				<Textarea
					id="prompt"
					bind:value={prompt}
					disabled={!isOwner || isCode}
					rows={4}
					class="max-h-60 {isCode ? 'font-mono text-xs' : ''}"
					placeholder="Что должен сделать агент"
				/>
			</div>

			<div class="grid gap-2">
				<Label>Модель</Label>
				<Select.Root type="single" bind:value={model} disabled={!isOwner}>
					<Select.Trigger class="w-full">
						<span class="truncate">
							{models.find((m) => m.id === model)?.name ?? (model || 'Выберите модель')}
						</span>
					</Select.Trigger>
					<Select.Content>
						{#each models as m (m.id)}
							<Select.Item value={m.id} label={m.name}>{m.name}</Select.Item>
						{/each}
					</Select.Content>
				</Select.Root>
			</div>

			{#if machines.length || machineId}
				<div class="grid gap-2">
					<Label>Машина</Label>
					<Select.Root type="single" bind:value={machineId} disabled={!isOwner}>
						<Select.Trigger class="w-full">
							<span class="truncate">
								{machines.find((m) => m.id === machineId)?.name ?? (machineId || 'Без машины')}
							</span>
						</Select.Trigger>
						<Select.Content>
							<Select.Item value="" label="Без машины">Без машины</Select.Item>
							{#each machines as m (m.id)}
								<Select.Item value={m.id} label={m.name}>{m.name}</Select.Item>
							{/each}
						</Select.Content>
					</Select.Root>
				</div>
			{/if}

			<div class="grid gap-2">
				<Label>Расписание</Label>
				<Select.Root
					type="single"
					value={schedule.kind}
					onValueChange={(v) => {
						// Start a custom rule from what the fields say now.
						if (v === 'custom' && !schedule.rrule) schedule.rrule = buildRrule(schedule) ?? '';
						schedule.kind = v as ScheduleKind;
					}}
					disabled={!canWrite}
				>
					<Select.Trigger class="w-full">{scheduleLabels[schedule.kind]}</Select.Trigger>
					<Select.Content>
						{#each kinds as kind (kind)}
							<Select.Item value={kind} label={scheduleLabels[kind]}>
								{scheduleLabels[kind]}
							</Select.Item>
						{/each}
					</Select.Content>
				</Select.Root>

				{#if schedule.kind === 'weekly'}
					<div class="flex gap-1">
						{#each weekdays as day (day.code)}
							<Button
								type="button"
								size="sm"
								class="flex-1 px-0"
								variant={schedule.days.includes(day.code) ? 'default' : 'outline'}
								aria-pressed={schedule.days.includes(day.code)}
								disabled={!canWrite}
								onclick={() => toggleDay(day.code)}
							>
								{day.label}
							</Button>
						{/each}
					</div>
				{/if}

				<div class="flex gap-2">
					{#if schedule.kind === 'once'}
						<Input type="date" aria-label="Дата" bind:value={schedule.date} disabled={!canWrite} />
					{/if}
					{#if schedule.kind === 'monthly'}
						<Input
							type="number"
							aria-label="День месяца"
							min={1}
							max={31}
							bind:value={schedule.monthDay}
							disabled={!canWrite}
						/>
					{/if}
					{#if schedule.kind === 'hourly'}
						<Input
							type="number"
							aria-label="Минута часа"
							min={0}
							max={59}
							bind:value={
								() => Number(schedule.time.slice(3)),
								(v) => {
									const minute = Math.min(59, Math.max(0, Math.trunc(Number(v) || 0)));
									schedule.time = `00:${String(minute).padStart(2, '0')}`;
								}
							}
							disabled={!canWrite}
						/>
					{:else if schedule.kind !== 'manual' && schedule.kind !== 'custom'}
						<Input type="time" aria-label="Время" bind:value={schedule.time} disabled={!canWrite} />
					{/if}
				</div>
				{#if schedule.kind === 'hourly'}
					<p class="text-xs text-muted-foreground">Минута часа, в которую запускать.</p>
				{/if}
				{#if schedule.kind === 'custom'}
					<Textarea
						aria-label="Правило RRULE"
						bind:value={schedule.rrule}
						disabled={!canWrite}
						rows={2}
						class="font-mono text-xs"
						placeholder="RRULE:FREQ=WEEKLY;BYDAY=MO,FR;BYHOUR=9;BYMINUTE=0"
					/>
				{/if}
				{#if otherSchedules > 0}
					<p class="text-xs text-muted-foreground">
						Ещё расписаний: {otherSchedules}. Они сохранятся, изменить их можно в веб-версии.
					</p>
				{/if}
				{#if automation?.is_active && automation.next_runs?.length}
					<p class="text-xs text-muted-foreground">
						Ближайшие запуски: {automation.next_runs.slice(0, 3).map(formatNs).join('; ')}
					</p>
				{/if}
			</div>

			<div class="flex items-center justify-between">
				<Label for="active">Включена</Label>
				<Switch id="active" bind:checked={active} disabled={!canWrite} />
			</div>

			{#if canWrite}
				<div class="grid gap-2">
					<Button type="submit" disabled={busy || problem !== null}>
						{isNew ? 'Создать' : 'Сохранить'}
					</Button>
					{#if problem}
						<p class="text-center text-xs text-muted-foreground">{problem}</p>
					{/if}
				</div>
			{/if}
		</form>

		{#if automation}
			<Separator />
			<section class="mx-auto max-w-3xl py-4">
				<h2 class="px-4 pb-2 text-sm font-semibold">История запусков</h2>
				{#if runs.length === 0}
					<p class="px-4 text-sm text-muted-foreground">Запусков ещё не было.</p>
				{/if}
				<ul>
					{#each runs as run (run.id)}
						<li>
							<!-- Only the owner can open the chat a run wrote to. -->
							<svelte:element
								this={run.chat_id && isOwner ? 'a' : 'div'}
								href={run.chat_id && isOwner ? `/chat/${run.chat_id}` : undefined}
								class="flex items-center gap-2 px-4 py-3 hover:bg-accent"
							>
								<div class="min-w-0 flex-1">
									<p class="text-sm">{formatNs(run.created_at)}</p>
									{#if run.error || run.output}
										<p class="line-clamp-2 text-xs text-muted-foreground">
											{run.error || run.output}
										</p>
									{/if}
								</div>
								<Badge variant={run.status === 'error' ? 'destructive' : 'secondary'}>
									{run.status === 'error' ? 'Ошибка' : 'Готово'}
								</Badge>
								{#if run.chat_id && isOwner}
									<ChevronRightIcon class="size-4 text-muted-foreground" />
								{/if}
							</svelte:element>
						</li>
					{/each}
				</ul>
				{#if moreRuns}
					<div class="px-4 pt-2">
						<Button variant="outline" class="w-full" onclick={() => loadRuns(true).catch(fail)}>
							Показать ещё
						</Button>
					</div>
				{/if}
			</section>

			{#if isOwner}
				<Separator />
				<div class="mx-auto flex max-w-3xl gap-2 p-4">
					<Button variant="destructive" class="flex-1" disabled={busy} onclick={remove}>
						<Trash2Icon />
						{confirmDelete ? 'Точно удалить вместе с историей?' : 'Удалить задачу'}
					</Button>
					{#if confirmDelete}
						<Button variant="outline" onclick={() => (confirmDelete = false)}>Отмена</Button>
					{/if}
				</div>
			{/if}
		{/if}
	{/if}
</main>
