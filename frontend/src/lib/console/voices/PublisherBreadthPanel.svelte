<script lang="ts">
	/** How many publishers reached each UTC day, and which days were unusual? */
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import HeadlineMetric from '$lib/components/HeadlineMetric.svelte';
	import Panel, { type PanelRecordState } from '$lib/components/Panel.svelte';
	import type { SeriesInput } from '$lib/charts/d3/dateSeries';
	import { deviationChip, deviationReadout } from '$lib/charts/flag-deviations/describe-deviation';
	import DeviationMarks from '$lib/charts/flag-deviations/DeviationMarks.svelte';
	import type { MovementPolarity } from '$lib/charts/theme';
	import HardwarePlot, { linePlotReserve } from '$lib/console/machine/HardwarePlot.svelte';
	import MeasuredWash from '$lib/console/machine/MeasuredWash.svelte';
	import { useHardwareSelection } from '$lib/console/machine/hardware-selection.svelte';
	import { headlineNames } from '$lib/console/machine/hardware-slots';
	import { useConsoleUtcDay } from '$lib/console/window-slot';
	import { plural } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import type { BreadthDay, BreadthRules } from './publisher-breadth';

	let { days, chart, rules, polarity, recordState, notes }: {
		days: readonly BreadthDay[]; chart: ChartConfig; rules: BreadthRules; polarity: MovementPolarity;
		recordState: PanelRecordState; notes: readonly string[];
	} = $props();

	const token = '--chart-measure';
	const slots = $derived(days.map(({ date }) => ({ key: date, date, runId: null })));
	const selection = useHardwareSelection(() => slots, (index) => days[index].publishers !== null);
	const active = $derived(selection.active ?? -1);
	const shown = $derived(days[active]);
	const today = useConsoleUtcDay();
	const count = (value: number) => formatNumber(value, chart.number_format, { exact: true });
	const values = $derived(days.map((day) => day.publishers));
	const baselines = $derived(days.map((day) => day.baseline));
	const movement = $derived(days.map(({ date, publishers }, index) =>
		({ day: date, value: publishers, ...headlineNames(slots, index) })));
	const series = $derived<SeriesInput[]>([{
		label: 'Publishers', token,
		points: days.map(({ date, publishers }) => ({
			date, key: date, value: publishers, ...(publishers === null ? {} : { shown: count(publishers) })
		}))
	}]);
	const events = $derived(days.map((day) => [
		{ label: 'Published articles', value: count(day.articles), swatch: null },
		...deviationReadout(day.baseline, 'day', chart.number_format, polarity)
	]));
	const compared = $derived(days.filter((day) => day.baseline !== null).length);
	const flagged = $derived(days.filter((day) => day.baseline?.side).length);
	const key = $derived([[
		{ label: 'Publishers', value: shown?.publishers == null ? 'Not recorded' : count(shown.publishers), swatch: `var(${token})` },
		{ label: `> ${rules.multiplier} SD`, value: compared === 0 ? 'none compared yet' : `${flagged} of ${compared} days`,
			swatch: null, mark: 'deviations' as const, polarity }
	]]);
	const help = $derived([
		'Different publishers among each UTC day\u2019s published articles. A publisher counts once, however many of its feeds or articles ran.',
		`A triangle marks a day more than ${plural(rules.multiplier, 'standard deviation', 'standard deviations')} (SD) above or below the mean of up to ${rules.history} earlier days; at least ${rules.minimum} are needed.`,
		`Days where fewer than ${rules.minIdentifiedPct}% of articles name a publisher are left blank. Today is still filling and is not compared.`
	]);
</script>

<Panel id="publisher-breadth" title="Publisher breadth" heading="h3" question="what happened" wide {help}
	state={recordState} partialNotes={notes} reserved={linePlotReserve(chart)}>
	{#if days.some((day) => day.publishers !== null)}
		<HeadlineMetric series={movement} index={active} emptyText="Not recorded" formatValue={count} {polarity}
			caption="Unique publishers" deviation={deviationChip(shown?.baseline ?? null, rules.multiplier)}
			incomparable={shown?.date === today() ? 'So far' : null}
			extraMeta={shown === undefined ? null : plural(shown.articles, 'article', 'articles')}
			pinnedDay={selection.heldDay} pinnedLabel={selection.heldLabel} onClearPin={selection.clear} />
		<HardwarePlot name="publisher-breadth" label="Publishers by UTC day" {chart} {slots} {selection}
			{series} {events} valueFormat={count} zero={false} integerTicks>
			{#snippet marks(geometry)}
				<MeasuredWash {geometry} {values} {token} />
			{/snippet}
			{#snippet top(geometry)}
				<DeviationMarks {geometry} {values} {baselines} {polarity} />
			{/snippet}
		</HardwarePlot>
		<CompactChartKey subject="Publisher breadth" groups={key} />
	{:else}<p>No day in this window names enough publishers to count them.</p>{/if}
</Panel>
