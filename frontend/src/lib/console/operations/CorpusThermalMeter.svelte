<script lang="ts">
	/** Show how much of the monthly old-article replacement goal is spent on the selected run. */
	import { percentOf } from '$lib/charts/rank';
	import { THERMAL_STRIP } from '$lib/charts/thermal-ramp';
	import { clockUtc, dayMonth } from '$lib/format';
	import { monthNameUtc } from './corpus-run-rows';
	import type { CorpusPlotItem } from './corpus-charts';

	let {
		item,
		formatInt,
		formatPct
	}: {
		item: CorpusPlotItem;
		formatInt: (value: number) => string;
		formatPct: (value: number) => string;
	} = $props();

	const replaced = $derived(item.monthReplacedAfter ?? 0);
	const target = $derived(Math.max(1, item.monthTargetRows ?? 1));
	const capacity = $derived(item.capacityRows ?? 0);
	const goalShare = $derived(Math.min(1, Math.max(0, replaced / target)));
	const capPct = $derived(capacity > 0 ? (replaced / capacity) * 100 : null);
	const when = $derived(
		item.kind === 'run'
			? `${dayMonth(item.day)} ${clockUtc(item.observedAt)}`
			: `${dayMonth(item.day)} UTC`
	);
	const monthText = $derived(item.rotationMonth ? ` (${monthNameUtc(item.rotationMonth)})` : '');
</script>

<div class="thermal-meter" data-corpus-thermal-meter role="group" aria-label="Monthly replacement progress">
	<p class="reading">
		<span>{when}{monthText}</span>
		<strong>{formatPct(goalShare * 100)}% of monthly goal ({formatInt(replaced)} / {formatInt(target)})</strong>
	</p>
	<div class="track" aria-hidden="true">
		<span class="ramp" style:background={THERMAL_STRIP}></span>
		{#if goalShare > 0}
			<span class="ramp fill" style:background={THERMAL_STRIP} style:--unfilled={percentOf(1 - goalShare)}></span>
		{/if}
		<span class="marker" style:--at={percentOf(goalShare)}></span>
	</div>
	<p class="scale">
		<span>0% Cold (untouched)</span>
		{#if capPct !== null}<span>{formatPct(capPct)}% of {formatInt(capacity)} capacity</span>{/if}
		<span>100% Hot ({formatInt(target)} goal)</span>
	</p>
</div>

<style>
	.thermal-meter {
		display: grid;
		gap: var(--console-control-padding-block);
		min-inline-size: 0;
		color: var(--color-text-secondary);
		font-family: var(--font-data);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		font-variant-numeric: tabular-nums;
		padding-block-start: var(--space-1);
	}
	p { margin: 0; }
	.reading, .scale {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: baseline;
		gap: 0 var(--console-control-gap);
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
		inset: 0;
		border-radius: inherit;
		opacity: 0.26;
	}
	.fill {
		clip-path: inset(0 var(--unfilled) 0 0);
		opacity: 1;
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
	@media (forced-colors: active) {
		.track { outline: 1px solid CanvasText; }
		.fill { background: CanvasText; forced-color-adjust: none; }
		.marker { background: CanvasText; border-color: Canvas; forced-color-adjust: none; }
	}
</style>
