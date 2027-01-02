<script lang="ts">
	/** Which way did a figure move, and is that good? One pill with an arrow. */
	import type { MovementPolarity, MovementVerdict } from '$lib/charts/theme';
	import type { DeltaDirection } from '$lib/console/compute-day-delta';

	let {
		text,
		verdict,
		direction,
		polarity,
		arrow = true
	}: {
		text: string;
		verdict: MovementVerdict | 'watch';
		direction: DeltaDirection;
		polarity: MovementPolarity;
		arrow?: boolean;
	} = $props();
</script>

<span class="delta-badge" data-movement-verdict={verdict} data-delta-direction={direction} data-polarity={polarity}>
	{#if arrow && direction !== 'flat'}<span class="delta-arrow {direction}" aria-hidden="true"></span>{/if}
	{text}
</span>

<style>
	/* Shared with a caller that paints its own pill in the same shape. */
	:global(.delta-badge) {
		display: inline-flex;
		align-items: center;
		gap: 0.28rem;
		padding: 0.2rem 0.52rem;
		border: 1px solid transparent;
		border-radius: var(--radius-full);
		font-family: var(--font-data);
		font-variant-numeric: tabular-nums;
		font-size: var(--console-small-size, var(--text-xs));
		line-height: 1;
		font-weight: 500;
		white-space: nowrap;
	}
	.delta-badge[data-movement-verdict='good'] {
		color: var(--headline-delta-good, var(--movement-good));
		background: var(--headline-delta-good-bg, color-mix(in srgb, var(--movement-good) 14%, transparent));
		border-color: var(--headline-delta-good-border, transparent);
	}
	.delta-badge[data-movement-verdict='bad'] {
		color: var(--headline-delta-bad, var(--movement-bad));
		background: var(--headline-delta-bad-bg, color-mix(in srgb, var(--movement-bad) 14%, transparent));
		border-color: var(--headline-delta-bad-border, transparent);
	}
	.delta-badge[data-movement-verdict='neutral'] {
		color: var(--color-text-secondary);
		background: var(--console-sub-active-bg, var(--tint-neutral));
	}
	.delta-badge[data-movement-verdict='watch'] {
		color: var(--chart-run-warning);
		background: color-mix(in srgb, var(--chart-run-warning) 16%, transparent);
		border-color: color-mix(in srgb, var(--chart-run-warning) 46%, transparent);
	}
	.delta-arrow {
		display: inline-block;
		inline-size: 0;
		block-size: 0;
		border-inline: 0.24em solid transparent;
	}
	.delta-arrow.up {
		border-block-end: 0.36em solid currentColor;
	}
	.delta-arrow.down {
		border-block-start: 0.36em solid currentColor;
	}
</style>
