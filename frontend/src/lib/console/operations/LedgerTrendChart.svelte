<script lang="ts">
	/** How did the top ledgers move day by day, and on which days did one grow unusually? */
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { dateSeries } from '$lib/charts/d3/dateSeries';
	import { emptyState } from '$lib/charts/d3/empty';
	import { deviationMarkPath } from '$lib/charts/flag-deviations/draw-mark';
	import { MARGIN, chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import type { ChartToken } from '$lib/charts/theme';
	import { shortDate } from '$lib/format';
	import { useNumberFormat } from '$lib/number-format-context';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import { formatStorageBytes } from './corpus-run-rows';
	import { ledgerDeviations } from './ledger-deviations';
	import { percentChange, type GrowthRow, type LedgerStorageRules, type LedgerView } from './ledger-storage';

	let {
		calendar,
		rows,
		colours,
		view,
		rules,
		knobs,
		chart
	}: {
		calendar: readonly string[];
		rows: readonly GrowthRow[];
		colours: ReadonlyMap<string, ChartToken>;
		view: LedgerView;
		rules: LedgerStorageRules;
		knobs: ConsoleConfig;
		chart: Pick<ChartConfig, 'tick_density' | 'readout_max_share'>;
	} = $props();

	const numberFormat = useNumberFormat();
	const frame = useChartFrame();
	let measured = $state<number | null>(null);

	// A byte tick without a needless ".0", as in 5 MB.
	const sizeTick = (bytes: number) => formatStorageBytes(bytes).replace('.0 ', ' ');
	const width = $derived(chartWidth(measured, knobs.chart_width));
	const plotted = $derived(rows.map((row) => row.bytes.map((bytes) => {
		if (bytes === null) return null;
		if (view === 'size') return bytes;
		return row.growth.first === 0 ? null : Math.round(((bytes - row.growth.first) / row.growth.first) * 1000) / 10;
	})));
	const deviations = $derived(rows.map((row) => ledgerDeviations(row.bytes, rules.deviationSd, rules.deviationMinChanges)));
	const geometry = $derived(rows.length === 0 ? null : dateSeries(rows.map((row, at) => ({
		label: row.label,
		token: colours.get(row.label)!,
		...(view === 'growth' ? { unit: '%' } : {}),
		points: calendar.map((date, day) => {
			const value = plotted[at]![day] ?? null;
			return view === 'size' && value !== null ? { date, value, shown: formatStorageBytes(value) } : { date, value };
		})
	})), {
		frame: frame(width, knobs.chart_height, MARGIN), density: chart.tick_density, valueTicks: 5, padding: 0.3,
		rule: { declined: 'ledger sizes, not how anything was written' }, number_format: numberFormat,
		// Sizes span orders of magnitude, so they read on a log axis; growth starts at zero and cannot.
		...(view === 'size' ? { logZeroLane: true, logTightTop: true, valueFormat: sizeTick } : {})
	}));
	const readout = $derived(geometry === null ? null : {
		...geometry.readout,
		// Rests on the newest day that has readings, not on today before the Gardener has run.
		resting: Math.max(0, ...plotted.map((values) => values.findLastIndex((value) => value !== null))),
		columns: geometry.dates.map(shortDate),
		events: geometry.readout.events.map((lines, day) => [...lines, ...rows.flatMap((row, at) => {
			const found = deviations[at]![day];
			return found ? [{
				label: row.label,
				value: `${percentChange(found.change)} in a day, usual ${percentChange(found.mean)} \u00b1 ${Math.round(found.sd)}%`,
				swatch: null,
				deviation: { side: found.side, paint: `var(${colours.get(row.label)})` }
			}] : [];
		})])
	});
</script>

<div use:observeWidth={(next) => (measured = next)} class="trend" data-ledger-trend={view}>
	{#if view === 'size' && geometry !== null}<p class="scale-note">Log scale</p>{/if}
	<DateSeries {geometry} empty={emptyState('quiet', 'No ledger size is recorded in this window.')}
		name="ledger-trend" label={view === 'growth' ? 'Growth of the top ledgers by day' : 'Size of the top ledgers by day'}
		{width} height={knobs.chart_height} {readout} readoutMaxShare={chart.readout_max_share}>
		{#snippet plotTop(drawn)}
			{#each rows as row, at (row.task)}
				{#each deviations[at]! as found, day (day)}
					{@const value = plotted[at]![day]}
					{#if found && value !== null && value !== undefined}
						<path class="deviation" fill="var({colours.get(row.label)})" data-ledger-deviation={found.side}
							d={deviationMarkPath(drawn.columns[day]!, drawn.axis.scale(value), found.side,
								drawn.frame.top, drawn.frame.bottom)} />
					{/if}
				{/each}
			{/each}
		{/snippet}
	</DateSeries>
</div>

<style>
	.trend { min-inline-size: 0; }
	.scale-note { margin: 0; color: var(--color-text-tertiary); font-size: var(--console-small-size); }
	.deviation { stroke: var(--color-surface); stroke-width: 1.3; stroke-linejoin: round; }
</style>
