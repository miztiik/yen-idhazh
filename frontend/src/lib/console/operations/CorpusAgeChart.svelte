<script lang="ts">
	/** Draw how old the corpus was at each day's end, as range candles against the age target. */
	import type { SeriesGeometry, SeriesInput } from '$lib/charts/d3/dateSeries';
	import type { ReadoutLine } from '$lib/charts/readout';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import CandleMarks from '$lib/console/machine/CandleMarks.svelte';
	import HardwarePlot from '$lib/console/machine/HardwarePlot.svelte';
	import { useHardwareSelection } from '$lib/console/machine/hardware-selection.svelte';
	import { dayMonth } from '$lib/format';
	import type { ChartConfig } from '$lib/server/config';
	import type { CorpusAge } from './corpus-day-ages';

	let { ages, days, targetDays, chart, formatInt }: {
		ages: readonly CorpusAge[];
		days: readonly string[];
		targetDays: number | null;
		chart: ChartConfig;
		formatInt: (value: number) => string;
	} = $props();

	const byDay = $derived(new Map(ages.map((reading) => [reading.day, reading])));
	const slots = $derived(days.map((day) => ({ key: day, date: day, runId: null })));
	const selection = useHardwareSelection(() => slots, (index) => byDay.has(slots[index]?.key ?? ''));
	const current = $derived(byDay.get(days[selection.active ?? -1] ?? ''));
	// Whole days, the way a person states an age.
	const age = (value: number) => formatInt(Math.floor(value));
	const readings = (reading: CorpusAge) => [
		['Min', reading.min], ['P25', reading.p25], ['Median', reading.median], ['P75', reading.p75], ['Max', reading.max]
	] as const;
	const candles = $derived(new Map(ages.map(({ day, min, p25, median, p75, max }) =>
		[day, [{ values: { min, low: p25, mid: median, high: p75, max } }]] as const)));
	// Every calendar day gets a column, so a slot and its column share one index; days without ages stay empty.
	const series: SeriesInput[] = $derived([{
		label: 'Days in the corpus', token: '--chart-measure', tooltipOnly: true,
		points: days.map((day) => {
			const reading = byDay.get(day);
			return {
				date: day, key: day, value: reading?.max ?? null,
				shown: reading && `${readings(reading).map(([label, value]) => `${label} ${age(value)}`).join(' \u00b7 ')} days`
			};
		})
	}]);
	const key: (ReadoutLine & { mark?: 'dash' })[] = $derived([
		{ label: 'Min-max whiskers \u00b7 P25-P75 body \u00b7 Median line', value: '', swatch: 'var(--chart-measure)' },
		...(targetDays === null ? []
			: [{ label: `${targetDays}-day target`, value: '', swatch: 'var(--chart-context-limit)', mark: 'dash' as const }])
	]);
	const strip = (reading: CorpusAge): ReadoutLine[] => [
		{ label: `${dayMonth(reading.day)} UTC`, value: `${formatInt(reading.articles)} articles`, swatch: null },
		...readings(reading).map(([label, value]) => ({ label, value: `${age(value)} days`, swatch: null }))
	];
</script>

{#snippet marks(geometry: SeriesGeometry)}
	<CandleMarks {geometry} {candles} token="--chart-measure" />
{/snippet}
{#snippet target({ columns, step, axis }: SeriesGeometry)}
	{#if targetDays !== null}
		<path d={`M${columns[0] - step / 2} ${axis.scale(targetDays)}H${columns[columns.length - 1] + step / 2}`} fill="none"
			stroke="var(--chart-context-limit)" stroke-width="1.45" stroke-dasharray="5 4" data-age-target-line />
	{/if}
{/snippet}

<CompactChartKey groups={[key]} subject="Chart key" />
<HardwarePlot name="corpus-age" label="Days each article has spent in the corpus, by UTC day" {chart} {slots}
	{selection} {series} valueFormat={(value) => `${age(value)} days`} floor={targetDays ?? undefined}
	extent={targetDays === null ? undefined : [0, targetDays]} {marks} top={target} />
{#if current}
	<CompactChartKey groups={[strip(current)]} subject="Ages on the selected day" />
{/if}
