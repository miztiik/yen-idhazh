<script lang="ts">
	/** Which speed has the reader rolled the wheel to? */
	import { untrack } from 'svelte';

	let {
		rates,
		rate,
		onpick,
		ondone
	}: {
		rates: readonly number[];
		rate: number;
		onpick: (rate: number) => void;
		/** The reader tapped a speed, so the wheel can close. */
		ondone: () => void;
	} = $props();
	const id = $props.id();
	let drum: HTMLDivElement | undefined = $state();
	let turned = 0;
	let swiped = false;
	let settle: ReturnType<typeof setTimeout> | undefined;

	const row = () => (drum!.firstElementChild as HTMLElement).offsetHeight;

	// A speed chosen outright ends any swipe, so nothing pending can replace it.
	function pick(option: number): void {
		swiped = false;
		clearTimeout(settle);
		onpick(option);
	}

	const step = (by: number) => {
		const next = rates[rates.indexOf(rate) + by];
		if (next !== undefined) pick(next);
	};

	function centre(behavior: ScrollBehavior): void {
		drum?.scrollTo({ top: rates.indexOf(rate) * row(), behavior });
	}

	// Numbers shrink and fade as they roll away from the middle.
	function shade(): void {
		const middle = drum!.scrollTop / row();
		[...drum!.children].forEach((item, index) => {
			const away = Math.abs(index - middle);
			const style = (item as HTMLElement).style;
			style.opacity = String(Math.max(0.5, 1 - away * 0.22));
			style.scale = String(Math.max(0.85, 1.2 - away * 0.2));
			item.toggleAttribute('data-centred', away < 0.5);
		});
	}

	function onscroll(): void {
		shade();
		// Only a swipe is picked from where the wheel rests; the wheel's own centring never is.
		if (!swiped) return;
		clearTimeout(settle);
		// Applied once the roll stops, because the browser's voice restarts its sentence on every change.
		settle = setTimeout(() => {
			// A closed wheel reads its position as zero, which would pick the first speed.
			if (drum?.clientHeight) onpick(rates[Math.round(drum.scrollTop / row())]!);
		}, 150);
	}

	// A finger or a pen can roll the wheel; a mouse cannot drag it.
	function onpointerdown(event: PointerEvent): void {
		swiped = event.pointerType !== 'mouse';
	}

	function onkeydown(event: KeyboardEvent): void {
		const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
		if (!by) return;
		event.preventDefault();
		step(by);
	}

	// One notch of a mouse wheel is one speed; left to scroll, a notch jumps two or three.
	$effect(() => {
		const rolled = drum!;
		const onwheel = (event: WheelEvent) => {
			event.preventDefault();
			turned += event.deltaY;
			if (Math.abs(turned) < 40) return;
			step(Math.sign(turned));
			turned = 0;
		};
		rolled.addEventListener('wheel', onwheel, { passive: false });
		return () => {
			rolled.removeEventListener('wheel', onwheel);
			clearTimeout(settle);
		};
	});

	// Re-centred only when the speed itself changes: every spoken word updates the player.
	const current = $derived(rate);
	$effect(() => {
		void current;
		untrack(() => centre('smooth'));
	});

	/** Called once the wheel is on screen, when its position can be set. */
	export function show(): void {
		swiped = false;
		clearTimeout(settle);
		centre('instant');
		shade();
		drum?.focus({ preventScroll: true });
	}
</script>

<div class="wheel">
	<span class="band" aria-hidden="true"></span>
	<div
		bind:this={drum}
		class="drum"
		role="listbox"
		tabindex="0"
		aria-label="Reading speed"
		aria-activedescendant="{id}-{rates.indexOf(rate)}"
		{onkeydown}
		{onpointerdown}
		{onscroll}
	>
		{#each rates as option, index (option)}
			<button
				type="button"
				role="option"
				id="{id}-{index}"
				tabindex="-1"
				aria-selected={option === rate}
				onclick={() => {
					pick(option);
					ondone();
				}}
			>
				{option}x
			</button>
		{/each}
	</div>
</div>

<style>
	.wheel {
		position: relative;
		inline-size: 6.5rem;
		block-size: 11.25rem;
		overflow: hidden;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-xl);
		background: var(--color-surface-raised);
		box-shadow: var(--shadow-lg);
		color: var(--color-text);
	}

	.band {
		position: absolute;
		inset-inline: var(--space-2);
		inset-block-start: calc(50% - 1.125rem);
		block-size: 2.25rem;
		border-radius: var(--radius-full);
		background: var(--color-tint-accent);
	}

	.drum {
		position: relative;
		block-size: 100%;
		overflow-y: auto;
		overscroll-behavior: contain;
		scroll-snap-type: y mandatory;
		scrollbar-width: none;
		padding-block: 4.5rem;
		border-radius: inherit;
		mask-image: linear-gradient(transparent, black 20%, black 80%, transparent);
	}

	.drum:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: -3px;
	}

	button {
		display: block;
		inline-size: 100%;
		block-size: 2.25rem;
		padding: 0;
		border: 0;
		background: transparent;
		color: inherit;
		font-size: var(--text-sm);
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		scroll-snap-align: center;
		cursor: pointer;
	}

	button:global([data-centred]) {
		color: var(--color-accent);
	}
</style>
