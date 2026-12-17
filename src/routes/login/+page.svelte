<script lang="ts">
	import { goto } from '$app/navigation';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { session } from '#lib/session.svelte.js';

	let email = $state('');
	let password = $state('');
	let error = $state<string | null>(null);
	let busy = $state(false);

	async function signIn(e: SubmitEvent) {
		e.preventDefault();
		error = null;
		busy = true;
		try {
			await session.signIn(email, password);
			await goto('/chats');
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			busy = false;
		}
	}
</script>

<main class="flex flex-1 items-center justify-center p-4">
	<Card.Root class="w-full max-w-sm">
		<Card.Header>
			<Card.Title>Вход</Card.Title>
			<Card.Description class="break-all">{session.serverUrl}</Card.Description>
		</Card.Header>
		<Card.Content>
			<form class="grid gap-4" onsubmit={signIn}>
				<div class="grid gap-2">
					<Label for="email">Email</Label>
					<Input id="email" type="email" bind:value={email} autocomplete="email" required />
				</div>
				<div class="grid gap-2">
					<Label for="password">Пароль</Label>
					<Input
						id="password"
						type="password"
						bind:value={password}
						autocomplete="current-password"
						required
					/>
				</div>
				{#if error}
					<p class="text-sm text-destructive">{error}</p>
				{/if}
				<Button type="submit" disabled={busy}>{busy ? 'Вхожу…' : 'Войти'}</Button>
				<Button variant="ghost" href="/connect">Другой сервер</Button>
			</form>
		</Card.Content>
	</Card.Root>
</main>
