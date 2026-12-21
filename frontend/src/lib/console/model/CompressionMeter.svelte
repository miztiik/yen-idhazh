<script lang="ts">
	import type { Frame } from '$lib/charts/frame';
	import { percentOf } from '$lib/charts/rank';
	import { REVERSED_THERMAL_STRIP } from '$lib/charts/thermal-ramp';
	import { shortDate } from '$lib/format';
	import { useNumberFormat } from '$lib/number-format-context';
	import { reductionPercent } from './summary-input-readout';

	let { date, value, low, frame }: { date: string | null; value: number | null; low: number; frame: Frame } = $props();
	const format = useNumberFormat();
	const pct = (fraction: number) => reductionPercent(fraction * 100, format);

	const zero = $derived(-low / (1 - low));
	const at = $derived(value === null ? null : (value - low) / (1 - low));
</script>

<div class="compression-meter" data-compression-meter role="group" aria-label="Selected-day median compression"
	style:margin-inline={`${frame.left}px ${frame.width - frame.right}px`}
	style:--ramp={REVERSED_THERMAL_STRIP}
	style:--zero={percentOf(zero)} style:--at={at === null ? undefined : percentOf(at)}>
	<p class="reading">
		{#if date !== null}<time datetime={date}>{shortDate(date)} UTC</time>{/if}
		<strong>{value === null ? 'Not measured' : pct(value)}</strong>
	</p>
	<div class="track" aria-hidden="true">
		<span class="ramp"></span>
		{#if value !== null && value > 0}
			<span class="ramp fill" style:--unfilled={percentOf(1 - value)}></span>
		{:else if value !== null && value < 0}
			<span class="overrun"></span>
		{/if}
		{#if low < 0}<span class="zero"></span>{/if}
		{#if at !== null}<span class="marker"></span>{/if}
	</div>
	<p class="scale">
		<span>{pct(low)}</span>
		{#if low < 0}<span>0% boundary</span>{/if}
		<span>100%</span>
	</p>
</div>

<style>
	.compression-meter {
		display: grid;
		gap: var(--console-control-padding-block);
		min-inline-size: 0;
		color: var(--color-text-secondary);
		font-family: var(--font-data);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		font-variant-numeric: tabular-nums;
		overflow-wrap: anywhere;
	}
	p { margin: 0; }
	.reading, .scale {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--console-control-gap);
		align-items: baseline;
	}
	.reading strong { color: var(--color-text); font-weight: var(--console-panel-title-weight); }
	.track {
		position: relative;
		block-size: var(--space-2);
		margin-block-start: calc(var(--space-1) / 2);
		border-radius: var(--console-control-radius);
		background: var(--color-surface-sunken);
	}
	.ramp {
		position: absolute;
		inset: 0 0 0 var(--zero);
		border-radius: inherit;
		background: var(--ramp);
		opacity: .38;
	}
	.fill { clip-path: inset(0 var(--unfilled) 0 0); opacity: 1; }
	.overrun {
		position: absolute;
		inset: 0 calc(100% - var(--zero)) 0 var(--at);
		background: var(--chart-marker);
	}
	.zero {
		position: absolute;
		inset-block: calc(-1 * var(--console-chart-axis-width));
		left: var(--zero);
		border-inline-start: var(--console-chart-axis-width) solid var(--chart-marker);
	}
	.marker {
		position: absolute;
		inset-block: calc(-1 * var(--console-chart-line-width));
		left: var(--at);
		transform: translateX(-50%);
		inline-size: calc(var(--space-1) + var(--console-chart-line-width));
		box-sizing: border-box;
		border: var(--console-chart-axis-width) solid var(--color-text);
		border-radius: calc(var(--console-control-radius) / 2);
		background: var(--color-surface-raised);
	}
	.scale { justify-content: space-between; }
	.scale > :last-child { margin-inline-start: auto; }
	@media (forced-colors: active) {
		.track { outline: 1px solid CanvasText; }
		.fill, .overrun { background: CanvasText; forced-color-adjust: none; }
		.marker { background: CanvasText; border-color: Canvas; forced-color-adjust: none; }
	}
</style>
