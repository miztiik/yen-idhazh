<script lang="ts">
	/** Which of the story's sentences have been read, as arcs round the button reading it? */
	let {
		diameter,
		count,
		at,
		share,
		running
	}: {
		/** The button's width in px at the default text size. */
		diameter: number;
		count: number;
		/** The sentence being read. */
		at: number;
		/** How far, 0 to 1, into that sentence; with `still`, counted by the words already said. */
		share: (still: boolean) => number;
		running: boolean;
	} = $props();

	// A thin line close to the button, with a clear break between arcs; px at the default text size.
	const LINE = 1.5;
	const OFFSET = 1.5;
	const BREAK = 2;

	const radius = $derived(diameter / 2 + OFFSET + LINE / 2);
	const box = $derived(2 * radius + LINE);
	// Round caps reach half a line past each end. Capped so a long story still shows its arcs.
	const gap = $derived(Math.min(50 / count, ((BREAK + LINE) / (2 * Math.PI * radius)) * 100));
	const arc = $derived(100 / count - gap);
	const start = (index: number) => -((index * 100) / count + gap / 2);
	let current: SVGCircleElement | undefined = $state();

	$effect(() => {
		void at;
		const line = current;
		if (!line) return;
		const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
		const draw = () => {
			const read = arc * share(still);
			// A round cap would draw a dot for an empty arc.
			line.style.visibility = read > 0 ? 'visible' : 'hidden';
			line.setAttribute('stroke-dasharray', `${read} 100`);
		};
		draw();
		if (!running || still) return;
		let frame = requestAnimationFrame(function step() {
			draw();
			frame = requestAnimationFrame(step);
		});
		return () => cancelAnimationFrame(frame);
	});
</script>

<svg class="sentence-ring" viewBox="0 0 {box} {box}" style:--box="{box / 16}rem" aria-hidden="true" data-sentence-ring>
	<g fill="none" stroke-width={LINE} stroke-linecap="round">
		{#each { length: count }, index (index)}
			<circle
				class={index < at ? 'read' : 'ahead'}
				cx={box / 2}
				cy={box / 2}
				r={radius}
				pathLength="100"
				stroke-dasharray="{arc} 100"
				stroke-dashoffset={start(index)}
			/>
		{/each}
		<circle bind:this={current} class="read" cx={box / 2} cy={box / 2} r={radius} pathLength="100" stroke-dashoffset={start(at)} />
	</g>
</svg>

<style>
	.sentence-ring {
		position: absolute;
		top: 50%;
		left: 50%;
		inline-size: var(--box);
		block-size: var(--box);
		overflow: visible;
		translate: -50% -50%;
		rotate: -90deg;
		pointer-events: none;
	}

	.ahead {
		stroke: color-mix(in srgb, var(--color-accent) 30%, transparent);
	}

	.read {
		stroke: var(--color-accent);
	}
</style>
