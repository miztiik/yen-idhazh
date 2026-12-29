<script lang="ts">
	/** How loud is the voice being heard right now, as five bars? */
	import { getContext } from 'svelte';
	import { LISTENING, type Listening } from '$lib/speech/listening-context';
	import { loudnessAt } from '$lib/speech/measure-loudness';
	import { shapeSoundBars } from '$lib/speech/shape-sound-bars';

	const listening = getContext<Listening | undefined>(LISTENING);
	let meter: HTMLSpanElement | undefined = $state();

	const mode = $derived(
		!listening?.playing || listening.loading ? 'flat' : listening.browserVoice ? 'loop' : 'live'
	);
	// The shape at rest: silent while waiting, full where the voice cannot be measured.
	const resting = $derived(shapeSoundBars(() => (mode === 'flat' ? 0 : 1)));
	const rem = (px: number) => `${px / 16}rem`;

	$effect(() => {
		if (mode !== 'live' || !meter || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		const bars = [...meter.children] as HTMLElement[];
		let heights = shapeSoundBars(() => 0);
		let frame = requestAnimationFrame(function draw() {
			const heard = listening!.heard();
			const want = shapeSoundBars((ago) => (heard ? loudnessAt(heard.loudness, heard.seconds - ago) : 0));
			// Rises fast and falls slowly, as a level meter does.
			heights = heights.map((height, index) => height + (want[index]! - height) * (want[index]! > height ? 0.5 : 0.2));
			bars.forEach((bar, index) => (bar.style.blockSize = rem(heights[index]!)));
			frame = requestAnimationFrame(draw);
		});
		return () => {
			cancelAnimationFrame(frame);
			for (const bar of bars) bar.style.blockSize = '';
		};
	});
</script>

<span class={['meter', mode]} aria-hidden="true" bind:this={meter}>
	{#each resting as height, index (index)}
		<i style:--rest={rem(height)}></i>
	{/each}
</span>

<style>
	.meter {
		display: inline-flex;
		align-items: center;
		gap: 0.09375rem;
		block-size: 0.6875rem;
	}

	i {
		inline-size: 0.125rem;
		block-size: var(--rest);
		min-block-size: 0.125rem;
		border-radius: var(--radius-full);
		background: currentColor;
	}

	/* The browser's voice cannot be measured, so the whole shape breathes and keeps its form. */
	.loop {
		animation: breathe 520ms cubic-bezier(0.45, 0, 0.55, 1) infinite alternate;
	}

	@keyframes breathe {
		from {
			transform: scaleY(0.6);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.loop {
			animation: none;
		}
	}
</style>
