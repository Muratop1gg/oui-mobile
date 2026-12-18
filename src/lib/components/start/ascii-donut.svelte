<!--
	Background of the start page: a spinning torus drawn with random characters.
	The classic "donut" projection: every point of the torus is rotated, projected and lit;
	brighter points get denser glyphs. Glyphs are random and slowly reshuffle.
-->
<script lang="ts">
	import { onMount } from 'svelte';

	let { class: className = '' }: { class?: string } = $props();

	const COLS = 72;
	const ROWS = 36;
	// From dim to bright.
	const BANDS = ['.`', ':;,-', '~=+<>', '*?/\\|ox', '0123456789abcdef', '#%&$@WMB'];

	let text = $state('');

	onMount(() => {
		const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		const glyph = new Uint8Array(COLS * ROWS).map(() => Math.floor(Math.random() * 256));
		let a = 1.0;
		let b = 0.6;
		let frame = 0;
		let raf = 0;
		let last = 0;

		const draw = () => {
			const out = new Array<string>(COLS * ROWS).fill(' ');
			const depth = new Float32Array(COLS * ROWS);
			const [sa, ca, sb, cb] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b)];
			for (let j = 0; j < 6.283; j += 0.07) {
				const [sj, cj] = [Math.sin(j), Math.cos(j)];
				for (let i = 0; i < 6.283; i += 0.02) {
					const [si, ci] = [Math.sin(i), Math.cos(i)];
					const h = cj + 2;
					const d = 1 / (si * h * sa + sj * ca + 5);
					const t = si * h * ca - sj * sa;
					const x = Math.floor(COLS / 2 + COLS * 0.36 * d * (ci * h * cb - t * sb));
					const y = Math.floor(ROWS / 2 + ROWS * 0.41 * d * (ci * h * sb + t * cb));
					if (x < 0 || x >= COLS || y < 0 || y >= ROWS) continue;
					const o = x + COLS * y;
					if (d <= depth[o]) continue;
					depth[o] = d;
					const lum = (sj * sa - si * cj * ca) * cb - si * cj * sa - sj * ca - ci * cj * sb;
					const level = Math.max(
						0,
						Math.min(BANDS.length - 1, Math.floor(((lum + 1.45) / 2.9) * BANDS.length))
					);
					const band = BANDS[level];
					out[o] = band[glyph[o] % band.length];
				}
			}
			const lines: string[] = [];
			for (let r = 0; r < ROWS; r++) lines.push(out.slice(r * COLS, (r + 1) * COLS).join(''));
			text = lines.join('\n');
		};

		const tick = (now: number) => {
			raf = requestAnimationFrame(tick);
			if (now - last < 1000 / 30) return;
			last = now;
			a += 0.035;
			b += 0.018;
			// Reshuffle a few glyphs every frame: the surface "flickers" without noise.
			if (++frame % 2 === 0) {
				for (let k = 0; k < 40; k++)
					glyph[Math.floor(Math.random() * glyph.length)] = Math.floor(Math.random() * 256);
			}
			draw();
		};

		draw();
		if (!reduced) raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
	});
</script>

<pre
	aria-hidden="true"
	class="pointer-events-none font-mono leading-[1.05] whitespace-pre select-none {className}">{text}</pre>
