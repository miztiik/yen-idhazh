<script lang="ts">
	import CutoffBubbles from '$lib/charts/d3/CutoffBubbles.svelte';
	import { cutoffBubbles } from '$lib/charts/d3/cutoffBubbles';
	import { emptyState } from '$lib/charts/d3/empty';
	import { AXIS_LABEL_GAP_PX, chartWidth, MARGIN, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { factsOf, recordsOf } from '$lib/charts/readout';
	import type { Row } from '$lib/data/ledger';
	import { shortDate } from '$lib/format';
	import { numberFormatter } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import { cutoffDetail, preferredCutoffDay } from './cutoff-detail';

	let { rows, dates, chart, day = $bindable(null) }: {
		rows: readonly Row[];
		dates: readonly string[];
		chart: ChartConfig;
		day: string | null;
	} = $props();
	let width = $state<number | null>(null);
	const fallback = $derived(preferredCutoffDay(rows, dates));
	const chosen = $derived(day !== null && dates.includes(day) ? day : fallback);
	const detail = $derived(chosen === null ? null : cutoffDetail(rows, chosen));
	const recorded = $derived(detail?.recorded ?? 0);
	const articles = $derived(detail?.articles ?? []);
	const omitted = $derived(recorded - articles.length);
	const omittedCutoffs = $derived(detail?.omittedCutoffs ?? 0);
	const plottedCutoffs = $derived(articles.filter(({ status }) => status === 'cutoff').length);

	const frame = useChartFrame(() => chart);
	// The observed range bracket has a gutter of its own.
	const margin = { ...MARGIN, right: MARGIN.right + 2 * AXIS_LABEL_GAP_PX };
	const box = $derived(frame(chartWidth(width, chart.width_px), chart.height_px, margin));
	const format = $derived(numberFormatter(chart.number_format));
	const whole = (value: number) => format(value, { exact: true });
	const minutes = (value: number) => format(value, { si: false });
	const MS_PER_MINUTE = 60_000;
	// The four priority readings are the two duration extremes and the first
	// and last cutoff. They still have a readout when a direct label cannot fit.
	const CALLOUT_LIMIT = 4;
	const geometry = $derived(cutoffBubbles(articles.map((row) => ({
		endMs: row.endMs, workMinutes: row.workMs / MS_PER_MINUTE, words: row.sourceWords, status: row.status,
		callout: row.status === 'cutoff' ? `${minutes(row.workMs / MS_PER_MINUTE)} min | ${whole(row.sourceWords)} words` : ''
	})), { box, density: chart.tick_density, numberFormat: chart.number_format,
		datedAxis: detail?.datedAxis ?? false, calloutLimit: CALLOUT_LIMIT }));
	const records = $derived(recordsOf(articles.map((row) => factsOf(row.item === null ? 'Article record' : `Item ${row.item}`, [
		{ label: 'Ended', value: row.endStamp.replace('T', ' ').replace('Z', ' UTC') },
		{ label: 'Recorded work', value: `${minutes(row.workMs / MS_PER_MINUTE)} min (${whole(row.workMs)} ms)` },
		{ label: 'Source words after the cap', value: whole(row.sourceWords) },
		{ label: 'Summary ending', value: row.status === 'cutoff' ? 'Cut off at the length limit' :
			row.finishReason === null ? 'Not reported' : `Reported: ${row.finishReason}` },
		{ label: 'Run', value: row.run },
		{ label: 'Source', value: row.source }
	], 'Not recorded'))));
	const empty = $derived(emptyState('quiet', recorded === 0
		? 'No articles were recorded for this digest day.'
		: 'No article on this digest day recorded an end time, work time and source word count together.'));
</script>

<div class="detail" data-cutoff-detail-day={chosen ?? undefined} data-cutoff-detail-plotted={articles.length}>
	{#if chosen !== null}
		<label>Digest day (UTC)
			<select value={chosen} onchange={(event) => day = event.currentTarget.value}>
				{#each [...dates].reverse() as date (date)}
					<option value={date}>{shortDate(date)}</option>
				{/each}
			</select>
		</label>
	{/if}
	{#if articles.length > 0}
		<p class="lede" data-lede>{whole(plottedCutoffs)} {plottedCutoffs === 1 ? 'summary cutoff' : 'summary cutoffs'}
			among {whole(articles.length)} plotted {articles.length === 1 ? 'article' : 'articles'}</p>
	{/if}
	<p data-comparison="Recorded work and article length by summary ending">Work excludes parked wait. Position in time shows when the article ended, not when the model call stopped.</p>
	{#if omitted > 0}
		<p class="coverage" data-cutoff-detail-omitted={omitted}>
			{whole(omitted)} of {whole(recorded)} {recorded === 1 ? 'article' : 'articles'}
			lacked an end time, work reading or word count.
			{#if omittedCutoffs > 0}That includes {whole(omittedCutoffs)} {omittedCutoffs === 1 ? 'reported summary cutoff' : 'reported summary cutoffs'}.{/if}
		</p>
	{/if}
	<div use:observeWidth={(value) => width = value}>
		{#key chosen}
			<CutoffBubbles {geometry} {records} {empty} width={box.width} height={box.height}
				maxShare={chart.readout_max_share} {minutes} words={whole} />
		{/key}
	</div>
</div>

<style>
	.detail { display: grid; gap: var(--space-2); min-inline-size: 0; }
	.detail > p { margin: 0; }
	label { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); font-size: var(--console-small-size); }
	select {
		min-block-size: var(--console-control-min-height); max-inline-size: 100%; padding-inline: var(--console-control-gap);
		font: inherit; color: var(--color-text); background: var(--color-surface); border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-sm);
	}
	select:focus-visible { outline: var(--console-chart-line-width) solid var(--color-focus); outline-offset: var(--space-1); }
	.coverage { color: var(--color-text-secondary); font-size: var(--console-small-size); }
</style>
