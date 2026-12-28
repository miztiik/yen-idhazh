<script lang="ts">
	/** Rank closed Top stories omission rules and summarize diversity cap tax over the window. */
	import { useNumberFormat } from '$lib/number-format-context';
	import { formatNumber } from '$lib/number-format';
	import { longDate } from '$lib/format';
	import RankedList from '$lib/components/RankedList.svelte';
	import { rankedList } from '$lib/charts/d3/rankedList';
	import EmptyState from '$lib/charts/d3/EmptyState.svelte';
	import { emptyState } from '$lib/charts/d3/empty';
	import type { ChartConfig } from '$lib/server/config';
	import { evidenceOf, rowsOf, type Answer } from '../voices/record';
	import { utcSpan } from '../window-coverage';
	import type { Range } from '../queries/window';
	import { selectionRunReadings, settleSelectionDays, summarizeOmissions } from './top-stories';

	let {
		answer,
		range,
		chart
	}: {
		answer: Answer;
		range: Range | null;
		chart: ChartConfig;
	} = $props();

	const numberFormat = useNumberFormat();
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const pct = (value: number) => `${formatNumber(value * 100, numberFormat, { si: false })}%`;
	const score = (value: number) => formatNumber(value, numberFormat, { si: false });
	// Only scores on the 0-to-1 scale are summarised, so an older window has none.
	const comparable = (value: number | null) => (value === null ? 'none scored 0 to 1' : score(value));

	const readings = $derived(selectionRunReadings(rowsOf(answer)) ?? []);
	const settled = $derived(settleSelectionDays(readings));
	const summary = $derived(summarizeOmissions(settled));
	const notes = $derived(evidenceOf(answer, range));

	const geometry = $derived(
		summary.measured
			? rankedList(
					summary.activeRules.map((rule) => ({
						label: rule.label,
						value: rule.count,
						status: rule.status,
						context: `${pct(rule.count / summary.totalItemsIn)} of evaluated`
					})),
					{
						order: 'largest-first',
						formatValue: (value) => `${count(value)} ${value === 1 ? 'cut' : 'cuts'}`
					}
				)
			: null
	);
	const maxCut = $derived(geometry?.max ?? 0);
	const maxText = $derived(maxCut === 1 ? '1 cut' : `${count(maxCut)} cuts`);
	const tail = $derived(
		summary.measured && summary.zeroRules.length > 0 && summary.activeRules.length > 0
			? `No cuts from: ${summary.zeroRules.map((rule) => rule.label).join(', ')}.`
			: null
	);
	const unmeasuredNote = $derived(
		summary.fallbackDays > 0
			? 'Only legacy fallback runs were recorded in this window; per-rule omissions and cap tax are not measured.'
			: 'No Top stories selection runs are available for this period.'
	);
	const empty = $derived.by(() => {
		if (answer === 'pending') return emptyState('loading');
		if (answer.state === 'missing') {
			return emptyState('missing', 'No Top stories selection runs have been published yet.');
		}
		if (answer.state === 'unreachable') {
			const at = 'at' in answer ? ` for ${longDate(answer.at)} UTC` : '';
			const missing = 'fault' in answer && answer.fault === 'day-missing';
			return emptyState(
				'unreachable',
				missing
					? `No Top stories selection record was listed${at}.`
					: `The Top stories selection record could not be read${at}.`
			);
		}
		return null;
	});
</script>

<p>Every evaluated article not selected as a lead lands in one of twelve closed omission rules.</p>
{#if empty !== null}
	<EmptyState
		drawing={empty}
		height={chart.height_px}
		width={chart.width_px}
		name="top-stories-cuts"
		label="Candidate omissions and cap tax"
	/>
{:else}
	{#if summary.measured}
		<p data-lede data-top-stories-cuts-lede>
			{count(summary.totalOmitted)} of {count(summary.totalItemsIn)} evaluated articles were omitted
			across {count(summary.apiDays)} API {summary.apiDays === 1 ? 'day' : 'days'}.
		</p>
		<p data-comparison="Pooled omission counts across closed selection rules">
			Pooled counts across the twelve closed omission rules, ranked largest first.
		</p>
	{/if}
	{#if range !== null}
		<p data-top-stories-cuts-coverage>
			{count(summary.apiDays)} of {count(range.asked)} dates with API omission counts
			({utcSpan({ start: range.from, end: range.to })}).
			{#if summary.fallbackDays > 0}
				{count(summary.fallbackDays)} legacy fallback {summary.fallbackDays === 1 ? 'day' : 'days'} excluded.
			{/if}
		</p>
	{/if}
	{#if notes.length}
		<p data-record-note><strong>Partial record.</strong> {notes.join(' ')}</p>
	{/if}
	{#if summary.distinctSetups > 1}
		<p data-record-note data-top-stories-setup-note>
			Selection setup changed within this window ({count(summary.distinctSetups)} setups pooled); a pooled ranking has no dated change line.
		</p>
	{/if}
	{#if summary.measured}
		<p class="cap-tax" data-top-stories-cap-tax>
			{#if summary.cappedAboveCutoffTotal > 0}
				<span class="cap-tax-swatch" aria-hidden="true"></span>
				Cap tax: {count(summary.cappedAboveCutoffTotal)} diversity-capped
				{summary.cappedAboveCutoffTotal === 1 ? 'candidate' : 'candidates'} scored above the cutoff
				across {count(summary.capTaxDays)} {summary.capTaxDays === 1 ? 'day' : 'days'}
				(peak blocked score {comparable(summary.peakBlockedScore)}).
				Median cutoff score: {comparable(summary.medianCutoffScore)}{#if summary.medianRunnerUpScore !== null}; median runner-up: {score(summary.medianRunnerUpScore)}{/if}.
			{:else if summary.allBlackout}
				Cutoff score: none (0 leads selected across {count(summary.apiDays)}
				{summary.apiDays === 1 ? 'day' : 'days'}). Cap tax: 0 candidates blocked above cutoff.
			{:else}
				Cap tax: 0 diversity-capped candidates scored above the cutoff.
				Median cutoff score: {comparable(summary.medianCutoffScore)}{#if summary.medianRunnerUpScore !== null}; median runner-up: {score(summary.medianRunnerUpScore)}{/if}.
			{/if}
		</p>
	{/if}
	<RankedList
		caption="Candidate omissions by rule"
		{geometry}
		{maxText}
		measured={summary.measured}
		{unmeasuredNote}
		emptyNote="No articles were omitted from top stories on the recorded dates."
		token="--chart-measure"
		{tail}
	/>
{/if}

<style>
	.cap-tax {
		margin: var(--space-2) 0 var(--space-3);
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
		color: var(--color-text);
	}

	.cap-tax-swatch {
		display: inline-block;
		inline-size: var(--space-2);
		block-size: var(--space-2);
		margin-inline-end: var(--space-2);
		border-radius: var(--radius-full);
		background: var(--chart-run-warning);
		vertical-align: middle;
	}
</style>
