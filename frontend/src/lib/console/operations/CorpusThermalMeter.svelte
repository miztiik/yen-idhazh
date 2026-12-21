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
	<div
		class="track"
		role="meter"
		aria-label="Monthly replacement goal progress"
		aria-valuemin={0}
		aria-valuemax={target}
		aria-valuenow={replaced}
		aria-valuetext={`${formatPct(goalShare * 100)}% of monthly goal (${formatInt(replaced)} of ${formatInt(target)})`}
	>
		<span class="ramp" style:background={THERMAL_STRIP} aria-hidden="true"></span>
		{#if goalShare > 0}
			<span class="ramp fill" style:background={THERMAL_STRIP} style:--unfilled={percentOf(1 - goalShare)} aria-hidden="true"></span>
		{/if}
		<span class="marker" data-thermal-knob style:--at={percentOf(goalShare)} aria-hidden="true"></span>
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
		block-size: 10px;
		margin-block: 6px;
		border-radius: var(--radius-full);
		background: var(--color-surface-sunken);
		box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.35), inset 0 0 0 1px rgba(0, 0, 0, 0.14);
	}
	:global([data-theme='light']) .track {
		box-shadow: inset 0 1px 3px rgba(37, 37, 31, 0.2), inset 0 0 0 1px rgba(37, 37, 31, 0.08);
	}
	.ramp {
		position: absolute;
		inset: 0;
		border-radius: inherit;
		opacity: 0.28;
	}
	.fill {
		clip-path: inset(0 var(--unfilled) 0 0 round var(--radius-full));
		opacity: 1;
	}
	.marker {
		position: absolute;
		top: 50%;
		left: clamp(10px, var(--at), calc(100% - 10px));
		transform: translate(-50%, -50%);
		display: grid;
		place-items: center;
		inline-size: 20px;
		block-size: 20px;
		box-sizing: border-box;
		border-radius: var(--radius-full);
		background: linear-gradient(180deg, #f3f1ec 0%, #dedbd3 100%);
		box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45), 0 1px 2px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.75);
		transition: left var(--dur-base, 200ms) cubic-bezier(0.22, 1, 0.36, 1);
	}
	:global([data-theme='light']) .marker {
		background: linear-gradient(180deg, #ffffff 0%, #f3f1eb 100%);
		box-shadow: 0 2px 5px rgba(37, 37, 31, 0.28), 0 1px 2px rgba(37, 37, 31, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.95);
	}
	.marker::after {
		content: '';
		inline-size: 7px;
		block-size: 7px;
		border-radius: var(--radius-full);
		background: rgba(0, 0, 0, 0.16);
		box-shadow: inset 0 1px 1px rgba(0, 0, 0, 0.18);
	}
	@media (prefers-reduced-motion: reduce) {
		.marker { transition: none; }
	}
	@media (forced-colors: active) {
		.track { outline: 1px solid CanvasText; }
		.fill { background: CanvasText; forced-color-adjust: none; }
		.marker { background: CanvasText; border: 1px solid Canvas; forced-color-adjust: none; }
	}
</style>
