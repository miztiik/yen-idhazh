<script lang="ts">
	/** How much ledger data is stored each day, and which ledgers make it up? */
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { dateSeries } from '$lib/charts/d3/dateSeries';
	import { emptyState } from '$lib/charts/d3/empty';
	import { MARGIN, chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { SEGMENT_PALETTE, type MovementPolarity } from '$lib/charts/theme';
	import { daysInWindow, type TimeWindow } from '$lib/charts/viewport';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import { createDaySelection } from '$lib/console/sync-day-selection.svelte';
	import { rowsOf } from '$lib/console/voices/record';
	import { configuredCatalog } from '$lib/data/configured-catalog';
	import { dayMonth, shortDate } from '$lib/format';
	import { useNumberFormat } from '$lib/number-format-context';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import { formatStorageBytes } from './corpus-run-rows';
	import { gardenerReports } from './gardener-reports';
	import {
		ledgerSeries, namedShare, stackLayers, storageTotals, trackedLedgers, type LedgerStorageRules
	} from './ledger-storage';
	import type { OperationReading } from './operation-reads.svelte';

	let {
		viewport,
		reading,
		knobs,
		chart,
		rules,
		polarity
	}: {
		viewport: TimeWindow | null;
		reading: OperationReading;
		knobs: ConsoleConfig;
		chart: Pick<ChartConfig, 'tick_density' | 'readout_max_share'>;
		rules: LedgerStorageRules;
		polarity: MovementPolarity;
	} = $props();

	// "Other" is listed, never drawn, so a quiet neutral is all its swatch needs.
	const REST_FILL = 'color-mix(in oklab, var(--color-text-tertiary) 28%, var(--color-surface))';
	const MEASURES = [{ value: 'size', label: 'Size' }, { value: 'share', label: 'Share' }] as const;
	const ledgers = trackedLedgers(configuredCatalog);
	const numberFormat = useNumberFormat();
	const frame = useChartFrame();
	const selection = createDaySelection<string>();
	let measure = $state<'size' | 'share'>('size');
	let measured = $state<number | null>(null);

	const width = $derived(chartWidth(measured, knobs.chart_width));
	const calendar = $derived(viewport === null ? [] : daysInWindow(viewport));
	const all = $derived(ledgerSeries(calendar, gardenerReports(rowsOf(reading.answer)).byDay, ledgers));
	const totals = $derived(storageTotals(all, calendar));
	const layers = $derived(stackLayers(all, calendar, rules));
	const named = $derived(layers.filter((layer) => !layer.rest).length);
	const shares = $derived(namedShare(layers, totals)
		.map(({ day, value }) => ({ day, value: value === null ? null : Math.round(value * 10) / 10 })));
	const series = $derived(layers.map((layer, at) => ({
		label: layer.label,
		token: layer.rest ? '--chart-8' as const : SEGMENT_PALETTE[at]!,
		...(layer.rest ? { fill: REST_FILL, tooltipOnly: true } : {}),
		unit: measure === 'size' ? ' MB' : '%',
		points: calendar.map((date, day) => {
			const bytes = layer.bytes[day] ?? null;
			const total = totals[day]?.value ?? null;
			// Rounded down, so a stack never passes 100 and the axis ends there.
			const value = bytes === null ? null : measure === 'size' ? Math.round(bytes / 1e5) / 10
				: total ? Math.floor((bytes / total) * 1000) / 10 : 0;
			return measure === 'size' && bytes !== null ? { date, value, shown: formatStorageBytes(bytes) } : { date, value };
		})
	})));
	const geometry = $derived(all.length === 0 ? null : dateSeries(series, {
		frame: frame(width, knobs.chart_height, MARGIN), density: chart.tick_density, valueTicks: 5,
		padding: 0.3, rule: { declined: 'ledger sizes, not how anything was written' }, stacked: true,
		number_format: numberFormat
	}));
	const indexOfDay = (day: string | null) => {
		const at = day === null ? -1 : calendar.indexOf(day);
		return at < 0 ? null : at;
	};
	const hoveredIndex = $derived(indexOfDay(selection.hovered));
	const pinnedIndex = $derived(indexOfDay(selection.pinned));
	const resting = $derived(totals.findLastIndex(({ value }) => value !== null));
	const shown = $derived(hoveredIndex ?? pinnedIndex ?? Math.max(0, resting));
	const since = $derived.by(() => {
		const first = totals.find(({ value }) => value !== null);
		const at = totals[shown];
		if (!first?.value || !at?.value || first.day === at.day) return null;
		const pct = Math.round(((at.value - first.value) / first.value) * 100);
		return `${pct > 0 ? '+' : ''}${pct}% since ${dayMonth(first.day)}`;
	});
	const panelState = $derived(viewport === null || reading.answer === 'pending' ? 'loading' : 'ready');
</script>

<Panel id="ledger-storage" title="Ledger storage" wide actionsOnTitle question="how much data do the ledgers keep, and whose is it?"
	modelRule={{ name: 'ledger-storage', reason: 'Ledger sizes, not how anything was written.' }}
	help={[
		'Bytes each ledger keeps, as the Gardener recorded them at each daily wake: its compact files, or for traces and digest fragments the files in the days their window keeps. Test-run copies of ledgers share one row, test runs.',
		'Day metrics and the topic tree view are not sized, so they are not in this chart.',
		`The ${rules.stackSeries} largest ledgers are stacked; the rest are counted as Other in the key, not drawn.`,
		'A total marked partial is missing a ledger that reported earlier in the window.'
	]}>
	{#snippet actions()}
		<SlidingGroove name="ledger-storage-measure" ariaLabel="Ledger storage measure" options={MEASURES} value={measure}
			onChange={(value) => (measure = value)} />
	{/snippet}
	<div use:observeWidth={(next) => (measured = next)} class="storage" data-ledger-storage>
		<Reserved record panelState={panelState} height={knobs.chart_height} width={knobs.chart_width}
			name="ledger-storage" label="Compact storage by day and ledger">
			{#if geometry !== null}
				<div class="headlines">
					<div>
						<p class="figure-label">Total stored</p>
						<HeadlineMetric
							series={totals}
							index={shown}
							{polarity}
							pinnedDay={pinnedIndex === null ? null : selection.pinned}
							onClearPin={() => selection.clear()}
							formatValue={formatStorageBytes}
							extraMeta={since}
							flag={totals[shown]?.partial ? 'partial' : null}
						/>
					</div>
					<div data-top-share>
						<p class="figure-label">Top {named} share of total</p>
						<HeadlineMetric series={shares} index={shown} {polarity}
							formatValue={(value) => `${value.toFixed(1)}%`}
							formatDelta={(change) => `${change > 0 ? '+' : ''}${change.toFixed(1)} pts`} />
					</div>
				</div>
			{/if}
			<DateSeries {geometry} empty={emptyState('quiet', 'No ledger size is recorded in this window.')}
				name="ledger-storage" label="One stack a day, split by ledger"
				{width} height={knobs.chart_height}
				readout={geometry === null ? null : { ...geometry.readout, columns: geometry.dates.map(shortDate), resting: Math.max(0, resting) }}
				readoutMaxShare={chart.readout_max_share}
				inspected={hoveredIndex}
				held={pinnedIndex}
				onInspect={(column) => selection.hover(column === null ? null : calendar[column] ?? null)}
				onPick={(column) => { const day = calendar[column]; if (day !== undefined) selection.pin(day); }}
				onClear={() => selection.clear()} />
		</Reserved>
	</div>
</Panel>

<style>
	.storage { display: grid; gap: var(--space-2); min-inline-size: 0; }
	.headlines { display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-6); }
	.headlines > div { min-inline-size: 0; }
	.figure-label { margin: 0 0 var(--space-1); font-size: var(--console-small-size); color: var(--color-text-secondary); }
</style>
