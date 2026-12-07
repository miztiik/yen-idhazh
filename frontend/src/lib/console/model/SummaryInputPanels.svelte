<script lang="ts">
	/** Read the two chart populations together without blending them. */
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { emptyState, recordEmptyState } from '$lib/charts/d3/empty';
	import { AXIS_LABEL_GAP_PX, chartWidth, labelWidth, MARGIN, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import WindowCoverage from '$lib/components/WindowCoverage.svelte';
	import type { TimeWindow } from '$lib/charts/viewport';
	import type { ChartConfig } from '$lib/server/config';
	import type { Range } from '../queries/window';
	import { datesOf, evidenceOf, rowsOf, type Answer } from '../voices/record';
	import CompressionMeter from './CompressionMeter.svelte';
	import InputWordMarks from './InputWordMarks.svelte';
	import { articleInputCuts } from './article-input-cuts';
	import { summaryInputDays } from './summary-input-days';
	import { inputTimelines } from './summary-input-chart';
	import { feedName, inputCutPaint, inputWords, summaryInputReadout } from './summary-input-readout';

	let { answers, range, common, chart, settings, exampleLimit }: {
		answers: readonly Answer[]; range: Range | null; common: TimeWindow | null; chart: ChartConfig;
		settings: { capWords: number; feedNames: Readonly<Record<string, string>> };
		exampleLimit: number;
	} = $props();
	/** The series and their configured paint have five rank slots, not five invented feeds. */
	const FEED_RANKS = 5;
	const frame = useChartFrame(() => chart);
	let width = $state<number | null>(null);
	let inspected = $state<number | null>(null);
	let picked = $state<number | null>(null);
	const calendar = $derived(range === null ? [] : datesOf(range));
	const scoreAnswer = $derived(answers[0] ?? 'pending');
	const cutAnswer = $derived(answers[1] ?? 'pending');
	const inputs = $derived(summaryInputDays(rowsOf(scoreAnswer), calendar));
	const cuts = $derived(articleInputCuts(rowsOf(cutAnswer), calendar, FEED_RANKS, exampleLimit));
	const names = $derived.by(() => {
		const labels = cuts.feeds.map(({ id }) => feedName(id, settings.feedNames));
		return cuts.feeds.map(({ id }, rank) => ({
			id, label: labels.indexOf(labels[rank]) === labels.lastIndexOf(labels[rank]) && labels[rank] !== 'No ranked cuts'
				? labels[rank] : `${labels[rank]} (${id})`
		}));
	});
	const format = $derived(chart.number_format);
	const readout = $derived(summaryInputReadout(calendar, inputs, cuts.days, names, settings.feedNames, format));
	const hoverReadout = $derived(summaryInputReadout(calendar, inputs, cuts.days, names, settings.feedNames, format, true));
	const size = $derived(chartWidth(width, chart.width_px));
	const box = $derived.by(() => {
		const probe = frame(size, chart.height_px);
		const longest = Math.max(settings.capWords, ...[...inputs.values()].map(({ max }) => max),
			...[...cuts.days.values()].flatMap(({ caps }) => caps));
		const reductionLow = Math.floor(100 * Math.min(0, ...[...inputs.values()].map(({ compression }) => compression)));
		const totalCuts = cuts.feeds.reduce((sum, feed) => sum + feed.count, 0);
		const tickLabels = [inputWords(longest, format), `${reductionLow}%`, '100%', inputWords(totalCuts, format)];
		const left = Math.max(MARGIN.left, ...tickLabels.map((label) => Math.ceil(labelWidth(label, probe.labels) + AXIS_LABEL_GAP_PX)));
		return frame(size, chart.height_px, { ...MARGIN, left });
	});
	const plots = $derived(inputTimelines(calendar, inputs, cuts.days, names, settings.capWords, {
		frame: box, density: chart.tick_density, valueTicks: chart.tick_density, number_format: format
	}));
	const active = $derived(inspected ?? picked);
	const day = $derived(calendar[active ?? readout.resting] ?? null);
	const highlight = $derived(active ?? (calendar.length ? readout.resting : null));
	const compression = $derived(day === null ? null : inputs.get(day)?.compression ?? null);
	const upperNotes = $derived(evidenceOf(scoreAnswer, range));
	const lowerNotes = $derived(evidenceOf(cutAnswer, range));
	const hasCuts = $derived([...cuts.days.values()].some(({ caps }) => caps.length > 0));
	const hasUnmeasuredCuts = $derived([...cuts.days.values()].some(({ measured }) => measured === 0));
	const windowSpan = $derived(range === null ? null : { start: range.from, end: range.to });
	const label = 'Article inputs cut before summarizing';

	function drawing(answer: Answer, quiet: string) {
		if (answer === 'pending') return recordEmptyState('loading');
		return answer.state === 'ok' || answer.state === 'quiet'
			? emptyState('quiet', quiet)
			: recordEmptyState(answer.state);
	}

	function inspect(column: number | null) { inspected = column; }
	function pick(column: number) { picked = picked === column ? null : column; }
	function clear() { inspected = picked = null; }

	$effect(() => {
		void range?.from;
		void range?.to;
		clear();
	});
</script>

<div data-summary-input-timelines use:observeWidth={(value) => (width = value)}>
	<WindowCoverage span={windowSpan} {common} />
	{#each upperNotes as note}<p data-record-note>{note}</p>{/each}
	{#if plots.words !== null}
		<p class="chart-key" aria-label="Cutoff key">
			{#if settings.capWords > 0}<span><i class="dash" aria-hidden="true"></i>Current cap (reference): {inputWords(settings.capWords, format)} words</span>{/if}
			{#if hasCuts}<span><i class="diamond" aria-hidden="true"></i>Observed input cut</span>{/if}
		</p>
		{#if scoreAnswer !== 'pending' && scoreAnswer.state !== 'ok'}
			<p data-record-note>Evaluated inputs: {drawing(scoreAnswer, 'Nothing recorded.').sentence}</p>
		{/if}
		{#if cutAnswer === 'pending'}
			<p data-record-note>Loading extraction cuts.</p>
		{:else if cutAnswer.state === 'missing' || cutAnswer.state === 'unreachable'}
			<p data-record-note>Extraction cuts: {drawing(cutAnswer, 'Nothing recorded.').sentence}</p>
		{/if}
	{/if}
	<DateSeries geometry={plots.words} empty={drawing(scoreAnswer, 'No evaluated input lengths recorded.')}
		name="summary-input-words" label="Evaluated article input words by UTC day, logarithmic scale"
		width={size} height={box.height} {readout} hover={{ name: 'summary-input-words', readout: hoverReadout, footnote: false }}
		sharedReadout picked={highlight} tintPicked lede
		onInspect={inspect} onPick={pick} onClear={clear}>
		{#snippet plotMarks(geometry)}
			<InputWordMarks {geometry} {inputs} cuts={cuts.days} cap={settings.capWords} />
		{/snippet}
	</DateSeries>
	{#if scoreAnswer === 'pending' || plots.words !== null || plots.compression !== null}
		<div class="companion">
			<h4>Median compression <span>Words removed by the summary</span></h4>
			<DateSeries geometry={plots.compression} empty={drawing(scoreAnswer, 'No compression recorded.')}
				name="summary-input-compression" label="Median percentage of post-cap input words removed by the summary"
				width={size} height={box.height} {readout} hover={{ name: 'summary-input-compression', readout: hoverReadout, footnote: false }}
				sharedReadout picked={highlight} tintPicked
				onInspect={inspect} onPick={pick} onClear={clear} />
			{#if plots.compression !== null}
				<CompressionMeter date={day} value={compression} low={plots.compressionLow} />
			{/if}
		</div>
	{/if}
	<section class="cuts">
		<h4 class="cut-title">{label}</h4>
		<p class="cut-note">Up to five feeds by total cuts</p>
		{#each lowerNotes as note}<p data-record-note>{note}</p>{/each}
		<DateSeries geometry={plots.stacked} empty={drawing(cutAnswer, 'No measured extraction cuts recorded.')}
			name="article-input-cuts" {label} width={size} height={box.height} {readout}
			hover={{ name: 'article-input-cuts', readout: hoverReadout, footnote: false }} sharedReadout
			picked={highlight} tintPicked onInspect={inspect} onPick={pick} onClear={clear}>
			{#snippet plotMarks(geometry)}
				{#each geometry.dates as date, index (date)}
					{#if cuts.days.get(date)?.measured === 0}
						{@const x = geometry.columns[index]}
						{@const half = geometry.bandwidth / 4}
						{@const y = geometry.frame.bottom - geometry.frame.labels.fontSize / 2}
						<line class="unmeasured" x1={x - half} x2={x + half} y1={y} y2={y} data-input-cut-unmeasured={date} />
					{/if}
				{/each}
			{/snippet}
		</DateSeries>
		{#if plots.stacked !== null}
			<p class="chart-key" aria-label="Feeds ranked by cut articles">
				{#each names as feed, rank (feed.id)}
					<span><i aria-hidden="true" style:background={inputCutPaint(rank)}></i>{feed.label}</span>
				{/each}
				{#if plots.stacked.bars.some((bar) => bar.value === 0)}
					<span><i class="zero" aria-hidden="true"></i>No ranked cuts</span>
				{/if}
				{#if hasUnmeasuredCuts}
					<span><i class="unmeasured-key" aria-hidden="true"></i>Lengths not measured</span>
				{/if}
			</p>
		{/if}
	</section>
	{#if plots.words !== null || plots.stacked !== null}
		<details class="readings">
			<summary>Day details{day === null ? '' : `: ${readout.columns[active ?? readout.resting]}`}</summary>
			<ChartReadout {readout} at={active} name="summary-input" maxShare={chart.readout_max_share}
				hint="" touchHint={false} />
		</details>
	{/if}
</div>

<style>
	.companion, .cuts { border-top: 1px solid var(--color-rule); padding-top: var(--console-control-gap); }
	.cuts { margin-block-start: var(--console-panel-gap); }
	.cut-title {
		font: var(--console-chart-title-weight) var(--console-chart-title-size)/var(--console-chart-title-leading) var(--console-chart-title-face);
		letter-spacing: var(--console-chart-title-tracking);
		margin: 0;
	}
	.cut-note {
		font: var(--console-chart-description-weight) var(--console-chart-description-size)/var(--console-chart-description-leading) var(--console-chart-description-face);
		color: var(--color-text-secondary);
		margin-block: var(--console-control-padding-block) var(--console-control-gap);
	}
	.companion h4 { font-size: var(--console-body-size); font-weight: var(--console-panel-title-weight); margin: 0; }
	.companion h4 span { font-weight: var(--console-body-weight); color: var(--color-text-secondary); }
	.chart-key {
		display: flex;
		flex-wrap: wrap;
		gap: var(--console-control-padding-block) var(--console-panel-gap);
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
		margin: var(--console-control-gap) 0;
	}
	.chart-key span { max-inline-size: 100%; overflow-wrap: anywhere; }
	.chart-key i { display: inline-block; inline-size: var(--space-2); block-size: var(--space-2); margin-inline-end: var(--space-1); }
	.chart-key .dash { inline-size: var(--space-4); block-size: 0; vertical-align: middle; border-block-start: 1px dashed var(--chart-context-limit); }
	.chart-key .diamond { border: 1px solid var(--chart-context-limit); transform: rotate(45deg); }
	.chart-key .zero { inline-size: var(--space-3); block-size: 0; vertical-align: middle; border-block-start: 2px solid var(--chart-measure); }
	.chart-key .unmeasured-key { inline-size: var(--space-3); block-size: 0; vertical-align: middle; border-block-start: 1px dashed var(--color-text-tertiary); }
	.unmeasured { stroke: var(--color-text-tertiary); stroke-width: var(--console-chart-axis-width); stroke-dasharray: 2 2; }
	.readings { margin-block-start: var(--console-control-gap); color: var(--color-text-secondary); }
	.readings summary { cursor: pointer; }
	.readings summary:focus-visible { outline: var(--console-chart-line-width) solid var(--color-focus); }
</style>
