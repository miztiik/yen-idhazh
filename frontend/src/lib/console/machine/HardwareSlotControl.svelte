<script lang="ts">
	/** Step over recorded positions without turning a resting slot into a pin. */
	import PinChip from '$lib/components/PinChip.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import { shortDate } from '$lib/format';
	import type { HardwareSelection } from './hardware-selection.svelte';

	let { selection, unit = 'slot', showPin = true }: {
		selection: HardwareSelection; unit?: string; showPin?: boolean;
	} = $props();
	const date = $derived(selection.restingSlot?.date ?? null);
</script>

<div class="slot-control" role="group" aria-label="Recorded {unit} selection">
	<button type="button" aria-label="Previous recorded {unit}" disabled={selection.position <= 0}
		onclick={() => selection.step(-1)}><Icon id="previous-edition" /></button>
	<span class="slot-reading" aria-live="polite">
		{#if date}<time datetime={date}>{shortDate(date)} UTC</time>{:else}<span>No recorded {unit}</span>{/if}
		{#if selection.count > 0}<small>{selection.position + 1} of {selection.count} {unit}s</small>{/if}
	</span>
	<button type="button" class="next" aria-label="Next recorded {unit}"
		disabled={selection.position < 0 || selection.position + 1 >= selection.count}
		onclick={() => selection.step(1)}><Icon id="previous-edition" /></button>
</div>
{#if showPin && selection.held !== null && date}
	<PinChip label={shortDate(date)} onClear={selection.clear} />
{/if}

<style>
	.slot-control {
		display: inline-grid;
		grid-template-columns: auto minmax(7ch, 1fr) auto;
		align-items: center;
		gap: var(--space-1);
		font-variant-numeric: tabular-nums;
		text-align: center;
	}
	button {
		display: grid;
		place-items: center;
		inline-size: var(--space-7);
		block-size: var(--space-7);
		border-radius: var(--radius-full);
		color: var(--color-text);
	}
	button:hover:not(:disabled) { background: var(--color-surface-raised); }
	button:disabled { color: var(--color-text-tertiary); opacity: 0.5; }
	.next :global(svg) { transform: rotate(180deg); }
	.slot-reading { display: grid; white-space: nowrap; }
	.slot-reading small { color: var(--color-text-secondary); }
</style>
