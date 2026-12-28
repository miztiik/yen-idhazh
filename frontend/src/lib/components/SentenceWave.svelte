<script lang="ts">
	/** What does the sentence being read sound like, and how far has the voice got? */
	import { barHeights, lengthInSeconds } from '$lib/speech/measure-loudness';
	import type { Heard } from '$lib/speech/read-stories-aloud';

	let {
		heard,
		moment,
		running,
		reached
	}: {
		heard: () => Heard | null;
		/** Changes with the sentence and its state, so a still wave is drawn again. */
		moment: string;
		running: boolean;
		/** How far, 0 to 1, when nothing can be measured: words read or voice downloaded. */
		reached: number;
	} = $props();

	// 3px bars and 2px gaps.
	const PITCH = 5;
	let width = $state(0);
	let height = $state(0);
	let path = $state('');
	let flat = $state(true);
	let host: HTMLDivElement | undefined = $state();
	let done: SVGSVGElement | undefined = $state();
	let drawn = '';
	let shown: Float32Array | null = null;

	function wavePath(levels: Float32Array): string {
		const middle = height / 2;
		return barHeights(levels, Math.max(1, Math.floor((width + 2) / PITCH)))
			.map((level, index) => {
				// Round caps add 1.5px at each end, so the shortest bar is a dot.
				const half = Math.max(0.01, (level * height - 3) / 2);
				return `M${index * PITCH + 1.5} ${middle - half}V${middle + half}`;
			})
			.join('');
	}

	function draw(still: boolean): void {
		const now = heard();
		const size = `${width}x${height}`;
		if ((now?.loudness ?? null) !== shown || size !== drawn) {
			const fresh = now !== null && now.loudness !== shown;
			shown = now?.loudness ?? null;
			drawn = size;
			flat = !shown;
			path = shown ? wavePath(shown) : `M1 ${height / 2}H${Math.max(1, width - 1)}`;
			if (fresh && !still) host?.animate([{ opacity: 0 }, { opacity: 1 }], 120);
		}
		// With reduced motion the fill steps a word at a time instead of sliding.
		const share = now && !still ? now.seconds / lengthInSeconds(now.loudness) : reached;
		if (done) done.style.clipPath = `inset(0 ${100 - Math.min(1, share) * 100}% 0 0)`;
	}

	$effect(() => {
		void moment;
		const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
		draw(still);
		if (!running || still) return;
		let frame = requestAnimationFrame(function step() {
			draw(still);
			frame = requestAnimationFrame(step);
		});
		return () => cancelAnimationFrame(frame);
	});
</script>

<div class="wave" class:flat aria-hidden="true" data-wave bind:this={host} bind:clientWidth={width} bind:clientHeight={height}>
	<svg {width} {height}><path class="rest" d={path} /></svg>
	<svg {width} {height} bind:this={done}><path class="done" d={path} /></svg>
</div>

<style>
	.wave {
		position: relative;
		block-size: 1.25rem;
	}

	svg {
		position: absolute;
		inset: 0;
		overflow: visible;
	}

	path {
		stroke-width: 3;
		stroke-linecap: round;
		fill: none;
	}

	.flat path {
		stroke-width: 2;
	}

	.rest {
		stroke: color-mix(in srgb, var(--color-accent) 28%, var(--color-surface-raised));
	}

	.done {
		stroke: var(--color-accent);
	}

	@container (min-width: 48rem) {
		.wave {
			block-size: 1.5rem;
		}
	}
</style>
