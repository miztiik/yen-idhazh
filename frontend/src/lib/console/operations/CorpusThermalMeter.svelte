<script lang="ts">
	/** Show how much of the monthly old-article replacement goal is spent on the selected run. */
	import { THERMAL_STRIP } from '$lib/charts/thermal-ramp';
	import ShareMeter from '$lib/components/ShareMeter.svelte';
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

<div data-corpus-thermal-meter>
	<ShareMeter
		groupLabel="Monthly replacement progress"
		share={goalShare}
		lead="{when}{monthText}"
		value="{formatPct(goalShare * 100)}% of monthly goal ({formatInt(replaced)} / {formatInt(target)})"
		scale={[
			'0% Cold (untouched)',
			...(capPct === null ? [] : [`${formatPct(capPct)}% of ${formatInt(capacity)} capacity`]),
			`100% Hot (${formatInt(target)} goal)`
		]}
		label="Monthly replacement goal progress"
		measure={{ max: target, now: replaced, text: `${formatPct(goalShare * 100)}% of monthly goal (${formatInt(replaced)} of ${formatInt(target)})` }}
		fill={THERMAL_STRIP}
		faint
	/>
</div>
