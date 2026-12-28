<script lang="ts">
	/** Separate terminal article reasons, actual requests, and closed-day publication outcomes. */
	import { hardwareSlots } from '$lib/console/machine/hardware-slots';
	import type { Range } from '$lib/console/queries/window';
	import type { ChartConfig } from '$lib/server/config';
	import { datesOf, evidenceOf, numberOf, rowsOf, type Answer } from '../record';
	import type { FeedChoice } from './active-feeds';
	import ArticlePublicationPanel from './ArticlePublicationPanel.svelte';
	import { useCurationGrain } from './curation-grain.svelte';
	import CurationTrend from './CurationTrend.svelte';
	import { orderedFeedRows, recordedRun } from './feed-evidence';
	import type { TrendPart } from './trend';

	type Reading = { answer: Answer; range: Range | null };
	let { feeds, selection, published, rejected, chart, catalog, publishers, reasons }: {
		feeds: Reading; selection: Reading; published: Reading; rejected: Reading; chart: ChartConfig;
		catalog: readonly FeedChoice[]; publishers: Readonly<Record<string, string>>; reasons: number;
	} = $props();
	const requestGrain = useCurationGrain();
	const feedRows = $derived(orderedFeedRows(rowsOf(feeds.answer)));
	const requestSlots = $derived(hardwareSlots(feedRows, feeds.range ? datesOf(feeds.range) : [],
		requestGrain.value, (row) => ({ date: row.date, runId: recordedRun(row) })));
	const amounts = $derived(requestSlots.map((slot) => {
		const known = slot.rows.flatMap((row) => numberOf(row.article_requests) ?? []);
		return known.length === 0 ? null : known.reduce((sum, value) => sum + value, 0);
	}));
	const requestParts: TrendPart[] = $derived([{ label: 'Dispatched requests', token: '--chart-measure', values: amounts }]);
</script>

<CurationTrend id="article-requests" title="Article request attempts" answer={feeds.answer}
	notes={evidenceOf(feeds.answer, feeds.range)} slots={requestSlots} parts={requestParts} {chart} grain={requestGrain}
	headlines={[{ label: 'Dispatched attempts', values: amounts, polarity: 'no-agreed-direction' }]}
	help={['Each dispatched article request counts once, including retries, redirects and alternate profiles. The published ledger does not split these attempts into first requests and retries.']}
	facts={requestSlots.map((slot) => slot.rows.some((row) => row.article_requests == null || row.counts_complete !== true)
		? [{ label: 'Coverage', value: 'Known attempts only' }] : [])}>
	{#snippet footer()}<p class="retry-note">Attempts include retries. The ledger does not count retries separately.</p>{/snippet}
</CurationTrend>

<ArticlePublicationPanel {feeds} {selection} {published} {rejected} {chart} {catalog} {publishers} {reasons}/>

<style>
	.retry-note { margin: var(--space-2) 0 0; font-size: var(--console-small-size); color: var(--color-text-secondary); }
</style>
