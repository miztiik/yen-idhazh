<script lang="ts">
	/** Separate terminal article reasons, actual requests, and closed-day publication outcomes. */
	import { grouped } from '$lib/charts/series';
	import { formatNumber } from '$lib/number-format';
	import { hardwareSlots } from '$lib/console/machine/hardware-slots';
	import type { Range } from '$lib/console/queries/window';
	import type { ChartConfig } from '$lib/server/config';
	import { datesOf, evidenceOf, rowsOf, type Answer } from '../record';
	import type { FeedChoice } from './active-feeds';
	import ArticlePublicationPanel from './ArticlePublicationPanel.svelte';
	import { useCurationGrain } from './curation-grain.svelte';
	import CurationTrend from './CurationTrend.svelte';
	import { orderedFeedRows, recordedRun } from './feed-evidence';
	import { summarizeArticleRequests } from './request-evidence';
	import { requestOutcomeTrend } from './request-trend';
	import PublisherRequestFailures from './PublisherRequestFailures.svelte';

	type Reading = { answer: Answer; range: Range | null };
	let { feeds, selection, published, rejected, chart, catalog, publishers, reasons }: {
		feeds: Reading; selection: Reading; published: Reading; rejected: Reading; chart: ChartConfig;
		catalog: readonly FeedChoice[]; publishers: Readonly<Record<string, string>>; reasons: number;
	} = $props();
	const count = (value: number) => grouped(value, chart.number_format);
	const requestGrain = useCurationGrain();
	const feedRows = $derived(orderedFeedRows(rowsOf(feeds.answer)));
	const requestSlots = $derived(hardwareSlots(feedRows, feeds.range ? datesOf(feeds.range) : [],
		requestGrain.value, (row) => ({ date: row.date, runId: recordedRun(row) })));
	const summaries = $derived(requestSlots.map((slot) => summarizeArticleRequests(slot.rows)));
	const amounts = $derived(summaries.map((row) => row.total));
	const requestParts = $derived(requestOutcomeTrend(summaries, reasons));
</script>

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
