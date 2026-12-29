<script lang="ts">
	/** How fast is the voice, and how does the reader change it? */
	import Icon from '$lib/icons/Icon.svelte';
	import SpeedWheel from './SpeedWheel.svelte';

	let {
		rates,
		rate,
		onpick,
		onstep
	}: {
		rates: readonly number[];
		rate: number;
		onpick: (rate: number) => void;
		onstep: (step: 1 | -1) => void;
	} = $props();
	const id = $props.id();
	let opener: HTMLButtonElement | undefined = $state();
	let sheet: HTMLDivElement | undefined = $state();
	let wheel: ReturnType<typeof SpeedWheel> | undefined = $state();

	// Above the number that opened it, kept on screen.
	function place(event: ToggleEvent): void {
		if (event.newState !== 'open' || !sheet || !opener) return;
		const box = opener.getBoundingClientRect();
		const left = box.left + box.width / 2 - sheet.offsetWidth / 2;
		sheet.style.left = `${Math.max(8, Math.min(window.innerWidth - sheet.offsetWidth - 8, left))}px`;
		sheet.style.top = `${box.top - sheet.offsetHeight - 8}px`;
		wheel?.show();
	}

	// Without preventDefault, Enter lands on the opener as focus returns and reopens the wheel.
	function closeOnEnter(event: KeyboardEvent): void {
		if (event.key !== 'Enter' || (event.target as Element).closest('button')) return;
		event.preventDefault();
		sheet?.hidePopover();
	}
</script>

<div class="speed" role="group" aria-label="Speed">
	<button type="button" class="step" aria-label="Slower" disabled={rate === rates[0]} onclick={() => onstep(-1)}>
		<Icon id="minus" size={14} />
	</button>
	<button
		bind:this={opener}
		type="button"
		class="rate"
		popovertarget="{id}-wheel"
		aria-haspopup="listbox"
		aria-label="Speed {rate}x. Choose a speed"
	>
		{rate}x<Icon id="go-top" size={12} />
	</button>
	<button type="button" class="step" aria-label="Faster" disabled={rate === rates.at(-1)} onclick={() => onstep(1)}>
		<Icon id="plus" size={14} />
	</button>
</div>

<div
	bind:this={sheet}
	id="{id}-wheel"
	class="sheet"
	popover="auto"
	role="dialog"
	tabindex="-1"
	aria-label="Reading speed"
	ontoggle={place}
	onkeydown={closeOnEnter}
>
	<SpeedWheel bind:this={wheel} {rates} {rate} {onpick} ondone={() => setTimeout(() => sheet?.hidePopover(), 220)} />
</div>

<style>
	.speed {
		display: flex;
		align-items: center;
		padding: var(--space-1);
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-full);
	}

	button {
		position: relative;
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		block-size: 2.125rem;
		padding: 0;
		border: 0;
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--color-text);
		cursor: pointer;
	}

	/* A taller target than the round highlight shows. */
	button::after {
		content: '';
		position: absolute;
		inset: -0.3rem 0;
	}

	.step {
		inline-size: 2.125rem;
	}

	.rate {
		gap: 0.1rem;
		min-inline-size: 3.5rem;
		font-size: var(--text-sm);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}

	button:hover:not(:disabled) {
		background: var(--color-tint-accent);
		color: var(--color-accent-strong);
	}

	.step:active:not(:disabled) {
		transform: scale(0.88);
	}

	button:disabled {
		cursor: default;
		opacity: 0.4;
	}

	button:focus-visible {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
	}

	.sheet {
		position: fixed;
		inset: auto;
		margin: 0;
		padding: 0;
		overflow: visible;
		border: 0;
		background: transparent;
	}

	.sheet:popover-open {
		animation: rise var(--dur-fast) var(--ease-standard);
	}

	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(0.4rem);
		}
	}

	/* A phone keeps the number only, so Next stays clear; the wheel still changes it. */
	@container (max-width: 25rem) {
		.step {
			display: none;
		}
	}
</style>
