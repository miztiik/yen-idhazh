<script lang="ts">
	/** Draw the additional daily distribution without changing the newest-run views. */
	import Series from '../model/Series.svelte';
	import { dailyShardRates } from './shard-rates';
	import { daysInWindow } from '../../charts/viewport';
	import { formatNumber } from '../../number-format';
	import type { SeriesInput } from '../../charts/d3/dateSeries';
	import type { ChartConfig } from '../../server/config';
	import type { Row } from '../../data/ledger';
	import type { Range } from '../queries/window';
	import type { ModelRule } from '../../charts/d3/model-rule';

	let { rows, range, chart, rule }: { rows: readonly Row[]; range: Range; chart: ChartConfig; rule: ModelRule } = $props();
	const days = $derived(dailyShardRates(rows, daysInWindow({ start: range.from, end: range.to })));
	const rate = (value: number) => formatNumber(value, chart.number_format, { si: false });
	const series = $derived<SeriesInput[]>([
		{ label: 'Median', token: '--chart-measure', points: days.map(({ date, median }) => ({ date, value: median })) },
		{ label: 'P90 (fast end)', token: '--chart-2', lineStyle: 'dotted', points: days.map(({ date, p90 }) => ({ date, value: p90 })) }
	]);
	const details = $derived(new Map(days.map(({ date, complete, recorded, p10, p95 }) => [date, [
		{ label: 'Complete shards', value: `${complete} of ${recorded}`, swatch: null },
		{ label: 'P10 (slow end)', value: p10 === null ? 'Not measured' : `${rate(p10)} /min`, swatch: null },
		{ label: 'P95 (fast end)', value: p95 === null ? 'Not measured' : `${rate(p95)} /min`, swatch: null }
	]])));
</script>

<section class="rates" aria-label="Daily attempts per minute by shard" data-shard-rate-history>
	<h3>Daily attempts per minute by shard</h3>
	<p data-comparison="each day's median and fast end across complete shards">
		Each complete shard contributes one rate: attempts, including failures, divided by its recorded item window.
		Shards count equally within their run day. P90 is the fast end, not a publication rate.
	</p>
	<Series {series} {rule} {chart} {details} name="shard-rates"
		note="No complete shard has an item window in these dates." />
</section>

<style>
	.rates { margin-block-start: var(--space-4); padding-block-start: var(--space-3); border-block-start: 1px solid var(--color-rule); }
	h3 { font-size: var(--text-base); }
</style>
