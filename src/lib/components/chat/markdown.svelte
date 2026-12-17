<script lang="ts">
	import DOMPurify from 'dompurify';
	import { marked } from 'marked';

	let { content }: { content: string } = $props();

	const html = $derived(
		DOMPurify.sanitize(marked.parse(content ?? '', { async: false, gfm: true, breaks: true }))
	);
</script>

<div
	class="prose max-w-none text-sm break-words prose-neutral dark:prose-invert prose-pre:overflow-x-auto"
>
	<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized with DOMPurify -->
	{@html html}
</div>
