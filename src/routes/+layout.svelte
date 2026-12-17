<script lang="ts">
	import './layout.css';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { ModeWatcher } from 'mode-watcher';
	import { Toaster } from '#lib/components/ui/sonner/index.js';
	import { push } from '#lib/push.svelte.js';
	import { session } from '#lib/session.svelte.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	onMount(() => {
		void session.restore();
	});

	// Keeps the server's push address current and opens tapped notifications.
	$effect(() => {
		if (session.user) void push.start();
	});

	// Send the user to the first screen they still need: server, then login, then chats.
	$effect(() => {
		if (!session.ready) return;
		const path = page.url.pathname;
		if (!session.serverUrl) {
			if (path !== '/connect') void goto('/connect', { replaceState: true });
		} else if (!session.user) {
			if (path !== '/login' && path !== '/connect') void goto('/login', { replaceState: true });
		} else if (path === '/' || path === '/login' || path === '/connect') {
			void goto('/chats', { replaceState: true });
		}
	});
</script>

<ModeWatcher />
<Toaster position="top-center" />

<div
	class="flex h-dvh flex-col bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-foreground"
>
	{#if session.ready}
		{@render children()}
	{/if}
</div>
