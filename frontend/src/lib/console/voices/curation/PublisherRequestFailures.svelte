<script lang="ts">
	/** Compare publisher request-failure shares only where the matching request counts are complete. */
	import { grouped } from '$lib/charts/series';
	import { rank } from '$lib/charts/rank';
	import { rankedGeometry } from '$lib/charts/d3/rankedList';
	import { formatNumber } from '$lib/number-format';
	import Panel from '$lib/components/Panel.svelte';
	import RankedList from '$lib/components/RankedList.svelte';
	import type { ChartConfig } from '$lib/server/config';
	import type { Range } from '$lib/console/queries/window';
	import { datesOf, evidenceOf, rowsOf, stateOf, unavailableDaysOf, type Answer } from '../record';
	import { publisherRequestSummaries } from './request-evidence';

	let { answer, range, chart, publishers, limit }: {
		answer: Answer; range: Range | null; chart: ChartConfig;
		publishers: Readonly<Record<string, string>>; limit: number;
	} = $props();
	const dates = $derived(range ? datesOf(range) : []);
	const rows = $derived(rowsOf(answer).filter((row) => typeof row.date === 'string' && dates.includes(row.date)));
	const summaries = $derived(publisherRequestSummaries(rows));
	const coverage = $derived(answer !== 'pending' && 'rows' in answer && answer.state === 'ok'
		&& range !== null && answer.through >= range.to
		&& Object.keys(answer.setAside).length === 0 && unavailableDaysOf(answer, dates).length === 0
		&& !answer.coverage?.unknownTail && (answer.coverage?.issues.length ?? 0) === 0);
	const count = (value: number) => grouped(value, chart.number_format);
	const percent = (value: number) => `${formatNumber(value * 100, chart.number_format, { si: false })}%`;
	const ranked = $derived(rankedGeometry(rank(summaries.flatMap((row) =>
		!coverage || row.failedShare === null ? [] : [{
			key: JSON.stringify(row.publisherId), value: row.failedShare, tiebreak: row.total ?? 0,
			row: {
				label: row.publisherId === null ? 'Publisher not recorded' : publishers[row.publisherId] ?? row.publisherId,
				value: percent(row.failedShare),
				context: `${count(row.failed)} of ${count(row.total ?? 0)} requests failed`
			}
		}]), limit)));
	const incomplete = $derived(summaries.filter((row) => row.total !== 0 && !row.complete).length);
	const knownZero = $derived(summaries.length > 0 && summaries.every((row) => row.complete && row.total === 0));
</script>

<Panel id="publisher-request-failures" title="Publisher request failures" heading="h3" question="what happened" wide
	state={stateOf(answer)} partialNotes={evidenceOf(answer, range)}
	help={['Failed article requests divided by all article requests for the same publisher and period. Feeds are pooled before division; retries, redirects and alternate profiles all count.',
		'The request volume is shown beside the percentage. This measures failed requests, not CPU use or avoidable work. Publishers come from the recorded run, not today’s source list.',
		'A percentage is withheld when request outcomes or the window are incomplete. Historical request counts remain available in Article request attempts.']}>
	<RankedList caption="Publishers by failed-request share" geometry={ranked} maxText={percent(ranked.max)}
		measured={coverage && (ranked.rows.length > 0 || knownZero)}
		unmeasuredNote="No publisher percentage: complete request outcomes are not recorded for this window."
		emptyNote="No article requests were dispatched in this window."
		tail={ranked.hidden > 0 ? `${count(ranked.hidden)} more publisher groups are not shown.` : null} />
	{#if incomplete > 0}
		<p class="coverage-note">{count(incomplete)} publisher groups have incomplete request outcomes; their percentages are not shown.</p>
	{/if}
</Panel>

<style>
	.coverage-note { margin: var(--space-2) 0 0; font-size: var(--console-small-size); color: var(--color-text-secondary); }
</style>
