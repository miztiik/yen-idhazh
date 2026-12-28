<script lang="ts">
	/** How loud is the voice being heard right now, as five bars? */
	import { getContext } from 'svelte';
	import { LISTENING, type Listening } from '$lib/speech/listening-context';
	import { loudnessAt } from '$lib/speech/measure-loudness';

	const listening = getContext<Listening | undefined>(LISTENING);
	// The middle bar is the voice now; each pair beside it trails it, a little shorter.
	const TRAIL = [[0.12, 0.6], [0.06, 0.8], [0, 1], [0.06, 0.8], [0.12, 0.6]] as const;
	const REST = 4;
	const FULL = 16;
	let meter: HTMLSpanElement | undefined = $state();

	const mode = $derived(
		!listening?.playing || listening.loading ? 'flat' : listening.browserVoice ? 'loop' : 'live'
	);

	$effect(() => {
		if (mode !== 'live' || !meter || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		const bars = [...meter.children] as HTMLElement[];
		let heights = bars.map(() => REST);
		let frame = requestAnimationFrame(function draw() {
			const heard = listening!.heard();
			heights = heights.map((height, index) => {
				const [ago, share] = TRAIL[index]!;
				const want = heard ? REST + (FULL - REST) * share * loudnessAt(heard.loudness, heard.seconds - ago) : REST;
				// Rises fast and falls slowly, as a level meter does.
				return height + (want - height) * (want > height ? 0.5 : 0.2);
			});
			bars.forEach((bar, index) => (bar.style.blockSize = `${heights[index]}px`));
			frame = requestAnimationFrame(draw);
		});
		return () => {
			cancelAnimationFrame(frame);
			for (const bar of bars) bar.style.blockSize = '';
		};
	});
</script>

<span class={['meter', mode]} aria-hidden="true" bind:this={meter}><i></i><i></i><i></i><i></i><i></i></span>

<style>
	.meter {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		block-size: 1rem;
	}

	i {
		inline-size: 3px;
		block-size: 4px;
		border-radius: 1.5px;
		background: currentColor;
	}

	/* The browser's voice cannot be measured, so the bars only breathe. */
	.loop i {
		block-size: 1rem;
		animation: breathe 520ms cubic-bezier(0.45, 0, 0.55, 1) infinite alternate;
	}

	.loop i:nth-child(2) {
		animation-duration: 420ms;
		animation-delay: -180ms;
	}

	.loop i:nth-child(3) {
		animation-duration: 600ms;
		animation-delay: -360ms;
	}

	.loop i:nth-child(4) {
		animation-duration: 460ms;
		animation-delay: -90ms;
	}

	.loop i:nth-child(5) {
		animation-duration: 560ms;
		animation-delay: -270ms;
	}

	@keyframes breathe {
		from {
			transform: scaleY(0.25);
		}
		to {
			transform: scaleY(1);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.loop i {
			animation: none;
		}

		.meter:not(.flat) i:nth-child(1),
		.meter:not(.flat) i:nth-child(5) {
			block-size: 6px;
		}

		.meter:not(.flat) i:nth-child(2),
		.meter:not(.flat) i:nth-child(4) {
			block-size: 11px;
		}

		.meter:not(.flat) i:nth-child(3) {
			block-size: 16px;
		}
	}
</style>
