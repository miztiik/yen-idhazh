<script lang="ts">
	/** Separate terminal article reasons, actual requests, and closed-day publication outcomes. */
	import { grouped } from '$lib/charts/series';
	import { formatNumber } from '$lib/number-format';
	import { hardwareSlots } from '$lib/console/machine/hardware-slots';
	import type { Range } from '$lib/console/queries/window';
	import type { ChartConfig } from '$lib/server/config';
	import { datesOf, evidenceOf, rowsOf, type Answer } from '../record';
	import { articleFailure } from './article-evidence';
	import ArticlePublicationPanel from './ArticlePublicationPanel.svelte';
	import { useCurationGrain } from './curation-grain.svelte';
	import CurationTrend from './CurationTrend.svelte';
	import { orderedFeedRows, recordedRun } from './feed-evidence';
	import { failureTrend } from './trend';
	import { summarizeArticleRequests } from './request-evidence';
	import { requestOutcomeTrend } from './request-trend';
	import PublisherRequestFailures from './PublisherRequestFailures.svelte';

	export type FeedChoice = { id: string; title: string; publisher_id: string | null; weight: number };
	type Reading = { answer: Answer; range: Range | null };
	let { feeds, selection, published, rejected, chart, catalog, publishers, reasons }: {
		feeds: Reading; selection: Reading; published: Reading; rejected: Reading; chart: ChartConfig;
		catalog: readonly FeedChoice[]; publishers: Readonly<Record<string, string>>; reasons: number;
	} = $props();
	const failureGrain = useCurationGrain();
	const requestGrain = useCurationGrain();
	const rejectedSlots = $derived(hardwareSlots(rowsOf(rejected.answer), rejected.range ? datesOf(rejected.range) : [],
		failureGrain.value, (row) => ({ date: row.date, runId: recordedRun(row) })));
	const failures = $derived(rejectedSlots.map(({ rows }) => rows.length ? rows.flatMap((row) => articleFailure(row) ?? []) : null));
	const count = (value: number) => grouped(value, chart.number_format);
	const feedRows = $derived(orderedFeedRows(rowsOf(feeds.answer)));
	const requestSlots = $derived(hardwareSlots(feedRows, feeds.range ? datesOf(feeds.range) : [],
		requestGrain.value, (row) => ({ date: row.date, runId: recordedRun(row) })));
	const summaries = $derived(requestSlots.map((slot) => summarizeArticleRequests(slot.rows)));
	const amounts = $derived(summaries.map((row) => row.total));
	const requestParts = $derived(requestOutcomeTrend(summaries, reasons));
</script>

<CurationTrend id="article-failure-reasons" title="Article failure reasons" answer={rejected.answer}
	notes={evidenceOf(rejected.answer, rejected.range)} slots={rejectedSlots} parts={failureTrend(failures, reasons, 'Recorded failures')}
	{chart} grain={failureGrain}
	facts={failures.map((rows) => rows === null ? [] : [{ label: 'Final article failures', value: count(rows.length) }])}
	help={[`The top ${reasons} final article failure reasons are named; any remaining failures are included as Other reasons.`, 'An article has one final outcome per processing attempt, after retries and alternate profiles finish. Individual failed requests belong in Article request attempts, not this chart.', 'Age, capacity and duplicate URLs are exclusions, not article failures. HTTP 403 and 429 are different reasons.']} />

<CurationTrend id="article-requests" title="Article request attempts" answer={feeds.answer}
	notes={evidenceOf(feeds.answer, feeds.range)} slots={requestSlots} parts={requestParts} {chart} grain={requestGrain}
	headlines={[{ label: 'Dispatched attempts', values: amounts, polarity: 'no-agreed-direction' }]}
	help={['Every dispatched article request counts, including retries, redirects and alternate profiles. A first request and its failed recovery are two requests but one final article failure.',
		'Failed requests include transport errors and HTTP refusals, even if a later request recovers. Redirect responses without transport failures are not article successes.',
		'Historical request counts without outcome summaries stay visible as Outcome not recorded; they are not zero failures.']}
	facts={summaries.map((row) => row.total === null ? [] : [
		{ label: 'Dispatched requests', value: count(row.total) },
		{ label: 'Failed-request share', value: row.failedShare === null ? row.total === 0 && row.complete ? 'No requests' : 'Not recorded for all requests' : `${formatNumber(row.failedShare * 100, chart.number_format, { si: false })}%` },
		...(!row.complete ? [{ label: 'Coverage', value: 'Known request counts only; percentage withheld' }] : [])
	])}>
	{#snippet footer()}<p class="retry-note">Requests measure work volume, not compute waste. Final article failures are counted separately.</p>{/snippet}
</CurationTrend>

<PublisherRequestFailures answer={feeds.answer} range={feeds.range} {chart} {publishers} limit={reasons} />

<ArticlePublicationPanel {feeds} {selection} {published} {rejected} {chart} {catalog} {publishers} {reasons}/>

<style>
	.retry-note { margin: var(--space-2) 0 0; font-size: var(--console-small-size); color: var(--color-text-secondary); }
</style>
