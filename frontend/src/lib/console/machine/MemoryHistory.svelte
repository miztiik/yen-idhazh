<script lang="ts">
	/** Compare the day's sampled middle with its highest observed item-end reading. */
	import Series from '../model/Series.svelte';
	import type { dailyMemoryHeld } from './memory-history';
	import type { SeriesInput } from '../../charts/d3/dateSeries';
	import type { ChartConfig } from '../../server/config';
	import { SERIES_TOKENS } from '../series-tokens';
	import { formatNumber } from '../../number-format';

	const BYTES_PER_GIB = 1024 ** 3;
	let { days, chart, picked, onPick }: {
		days: ReturnType<typeof dailyMemoryHeld>; chart: ChartConfig;
		picked: string | null; onPick: (date: string) => void;
	} = $props();
	const series = $derived<SeriesInput[]>([
		{ label: 'Median', token: SERIES_TOKENS['held-memory'], unit: ' GiB',
			points: days.map(({ date, median }) => ({ date, value: median === null ? null : median / BYTES_PER_GIB })) },
		{ label: 'Maximum observed', token: SERIES_TOKENS['held-memory'], unit: ' GiB', marker: 'open', lineStyle: 'dotted',
			points: days.map(({ date, max }) => ({ date, value: max === null ? null : max.held / BYTES_PER_GIB })) }
	]);
	const details = $derived(new Map(days.map(({ date, count, max }) => [date, [
		{ label: 'Article-end readings', value: formatNumber(count, chart.number_format, { exact: true }), swatch: null },
		...(max === null ? [] : [
			{ label: 'Maximum at', value: `${new Date(max.at).toISOString().slice(0, 19).replace('T', ' ')} UTC`, swatch: null },
			{ label: 'Shard', value: String(max.row.machine_shard ?? 'Not recorded'), swatch: null }
		])
	]])));
</script>

<p data-lede>Daily held memory at recorded article endings</p>
<p data-comparison="each day's median and highest observed held memory">
	Held memory is total RAM minus available RAM. Each reading is one machine at one article end, not a continuous peak or a sum across machines.
	Select a day to inspect its actual maximum.
</p>
<Series {series} {details} {chart} {picked} {onPick} name="memory-held-history"
	rule={{ declined: 'These readings describe machine memory, not a model setting comparison.' }}
	note="No time-stamped held memory was recorded in this window." />
