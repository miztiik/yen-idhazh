<script lang="ts">
	/** Compare closed publication days and inspect current and recorded publisher weights. */
	import { grouped } from '$lib/charts/series';
	import { SEGMENT_PALETTE } from '$lib/charts/theme';
	import { rankedGeometry } from '$lib/charts/d3/rankedList';
	import { rank } from '$lib/charts/rank';
	import Icon from '$lib/icons/Icon.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import RankedList from '$lib/components/RankedList.svelte';
	import { hardwareSlots } from '$lib/console/machine/hardware-slots';
	import type { Range } from '$lib/console/queries/window';
	import type { ChartConfig } from '$lib/server/config';
	import { datesOf, evidenceOf, numberOf, rowsOf, stateOf, unavailableDaysOf, type Answer } from '../record';
	import { activeFeeds, type FeedChoice } from './active-feeds';
	import { sourceLoss, sourceOffers } from './article-evidence';
	import ArticleFailureReasons from './ArticleFailureReasons.svelte';
	import ArticleLossPublishers from './ArticleLossPublishers.svelte';
	import CurationTrend from './CurationTrend.svelte';
	import { reasonTrend, type TrendPart } from './trend';

	type Reading = { answer: Answer; range: Range | null };
	let { feeds, selection, published, rejected, chart, catalog, publishers, reasons }: {
		feeds: Reading; selection: Reading; published: Reading; rejected: Reading; chart: ChartConfig;
		catalog: readonly FeedChoice[]; publishers: Readonly<Record<string, string>>; reasons: number;
	} = $props();
	let filter = $state('');
	let requestedFeed = $state('');
	let feedControl = $state<HTMLSelectElement | null>(null);
	const available = $derived(feeds.answer === 'pending' ? [] : activeFeeds(catalog, rowsOf(feeds.answer)));
	const availableIds = $derived(new Set(available.map(({ id }) => id)));
	const feed = $derived(available.find(({ id }) => id === requestedFeed));
	const shown = $derived(available.filter(({ id, title, publisher_id }) =>
		`${title} ${id} ${publisher_id === null ? '' : publishers[publisher_id] ?? ''}`.toLowerCase().includes(filter.trim().toLowerCase())));
	const weightFeeds = $derived(feed === undefined ? [] : feed.publisher_id === null ? [feed]
		: available.filter((entry) => entry.publisher_id === feed.publisher_id));
	const recorded = $derived.by(() => {
		const weights = new Map<string, Set<number>>();
		const ids = new Set(weightFeeds.map(({ id }) => id));
		for (const row of rowsOf(selection.answer)) {
			if (typeof row.feed_id !== 'string' || !ids.has(row.feed_id) || typeof row.weight !== 'number') continue;
			const values = weights.get(row.feed_id) ?? new Set<number>();
			values.add(row.weight);
			weights.set(row.feed_id, values);
		}
		return weights;
	});
	const dates = $derived(published.range ? datesOf(published.range) : []);
	const unusable = $derived(new Set([...unavailableDaysOf(published.answer, dates), ...unavailableDaysOf(rejected.answer, dates)]));
	const covered = $derived(new Set(dates.filter((day) => !unusable.has(day) && rejected.range !== null &&
		day >= (rejected.range.readFrom ?? rejected.range.from) && day <= rejected.range.to)));
	const answer = $derived(published.answer === 'pending' || rejected.answer === 'pending' || feeds.answer === 'pending' ? 'pending'
		: rejected.answer.state === 'missing' || rejected.answer.state === 'unreachable' ? rejected.answer : published.answer);
	const note = $derived([
		...evidenceOf(published.answer, published.range), ...evidenceOf(rejected.answer, rejected.range),
		...(feeds.answer !== 'pending' && feeds.answer.state !== 'ok' ? ['Feed status is unavailable; the active source list is used without recent retirement evidence.'] : [])
	]);
	const outcomes = $derived(sourceOffers(rowsOf(published.answer), rowsOf(rejected.answer), covered, availableIds));
	const visible = $derived(feed === undefined ? outcomes : outcomes.filter((row) => row.feed === feed.id));
	const slots = $derived(hardwareSlots(visible, dates, 'day', (row) => row));
	const losses = $derived(slots.map((slot) => slot.rows.length ? slot.rows.flatMap((row) => sourceLoss(row) ?? []) : null));
	const ranked = $derived(reasonTrend(losses, reasons, SEGMENT_PALETTE, 'Other source losses'));
	const parts: TrendPart[] = $derived([
		{ label: 'Published', token: '--chart-published', values: slots.map((slot) => slot.rows.length ? slot.rows.filter((row) => row.published).length : null) },
		{ label: 'Other unpublished', token: '--color-text-tertiary', values: slots.map((slot) => slot.rows.length
			? slot.rows.filter((row) => !row.published && row.losses.length === 0).length : null) },
		...ranked
	]);
	const count = (value: number) => grouped(value, chart.number_format);
	function inspectFeed(id: string) {
		requestedFeed = id;
		filter = '';
		feedControl?.focus({ preventScroll: true });
		feedControl?.scrollIntoView({ block: 'center' });
	}
	const coveredPublication = $derived(published.answer !== 'pending' && published.answer.state === 'ok'
		&& 'rows' in published.answer
		&& dates.length > 0 && unavailableDaysOf(published.answer, dates).length === 0
		&& Object.keys(published.answer.setAside).length === 0);
	const zeroPublished = $derived.by(() => {
		if (!coveredPublication) return rankedGeometry(rank([], reasons));
		const closed = new Set(dates);
		const suppliers = new Set(rowsOf(published.answer).filter((row) => row.outcome === 'ok').map((row) => row.source_id));
		const requests = new Map<string, number>();
		for (const row of rowsOf(feeds.answer)) {
			const amount = numberOf(row.article_requests);
			if (typeof row.feed_id !== 'string' || typeof row.date !== 'string' || !closed.has(row.date) || amount === null) continue;
			requests.set(row.feed_id, (requests.get(row.feed_id) ?? 0) + amount);
		}
		return rankedGeometry(rank(available.flatMap(({ id, title }) => {
			const amount = requests.get(id) ?? 0;
			return amount === 0 || suppliers.has(id) ? [] : [{ key: id, value: amount, row: {
				label: title, value: `${count(amount)} recorded requests`, status: '0 published'
			} }];
		}), reasons));
	});
</script>

{#snippet chooseFeed()}
	<div class="feed-picker">
		<label><span>Find a feed or publisher</span><span class="search"><Icon id="search" size={14} />
			<input type="search" bind:value={filter} placeholder="Name or feed ID" /></span></label>
		<label><span>Active feed</span>
			<select data-console-select bind:this={feedControl} value={feed?.id ?? ''} disabled={available.length === 0}
				onchange={(event) => { requestedFeed = event.currentTarget.value; }}>
				<option value="">All active feeds</option>
				{#if feed && !shown.includes(feed)}<option value={feed.id}>{feed.label}</option>{/if}
				{#each shown as entry (entry.id)}<option value={entry.id}>{entry.label}</option>{/each}
			</select>
		</label>
	</div>
{/snippet}

<CurationTrend id="article-publication" anchor="article-publication" title="Publication by feed" {answer} notes={note} {slots} {parts} {chart}
	note="Published articles and source losses per closed UTC day, not all errors."
	actions={chooseFeed}
	facts={slots.map(({ rows }) => rows.length ? [{ label: 'Offers', value: count(rows.length) }] : [])}
	help={['One address per feed and closed UTC day. If any attempt published, the address counts as published. Source losses follow the producer’s attribution rules. Other unpublished is not a total of errors.',
		'The feed picker also scopes Article failures by reason below. It lists active source entries, excluding recorded retirements for their current endpoints. Resting feeds are marked. Configured weights are current inputs; recorded weights apply only to saved selections.']}>
	{#snippet footer()}
		{#if feed}
			<a class="failure-link" href="#article-failure-reasons">See recorded failures for this feed</a>
			<dl class="weights">
				<dt>{feed.publisher_id === null ? feed.title : publishers[feed.publisher_id] ?? feed.title} weights</dt>
				{#each weightFeeds as entry (entry.id)}
					<dd>{entry.title}: {entry.weight.toFixed(2)} configured
						{#if recorded.has(entry.id)}; {[...recorded.get(entry.id)!].sort((a, b) => a - b).map((value) => value.toFixed(2)).join(', ')} used in selections
						{:else}; no selected weight recorded{/if}
					</dd>
				{/each}
			</dl>
		{/if}
	{/snippet}
</CurationTrend>

<ArticleFailureReasons answer={rejected.answer} range={rejected.range} {chart} {feed} {reasons} />

<ArticleLossPublishers {answer} notes={note} {chart} {dates} {outcomes} feeds={available} {publishers} limit={reasons}
	onFeedSelect={inspectFeed} />

<Panel id="zero-publications" title="Top feeds with nothing published" heading="h3" question="what happened" wide
	state={stateOf(published.answer)} partialNotes={evidenceOf(published.answer, published.range)}
	help={['Active feeds with recorded article requests and zero publications on the covered closed dates, ranked by requests. Select a feed to inspect its losses and recorded weights above.']}>
	<RankedList caption="Zero publications, by recorded requests" geometry={zeroPublished} maxText={`${count(zeroPublished.max)} requests`}
		measured={coveredPublication} unmeasuredNote="No zero-publication verdict: the closed record is incomplete."
		emptyNote="No active feed with recorded requests went unpublished in this window."
		selectedKey={feed?.id} onSelect={inspectFeed} />
</Panel>

<style>
	.feed-picker { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: end; }
	label { display: grid; gap: var(--space-1); min-width: 0; color: var(--color-text-secondary); font-size: var(--console-small-size); }
	input { min-width: 0; max-width: 100%; min-height: var(--console-control-min-height); color: var(--color-text); background: var(--color-surface); padding-inline: var(--space-2); border: 1px solid var(--color-rule-strong); border-radius: var(--console-control-radius); }
	.search { display: inline-flex; align-items: center; gap: var(--space-1); }
	.failure-link { display: inline-block; margin-top: var(--space-2); font-size: var(--console-small-size); text-decoration: underline; }
	.weights { margin: var(--space-3) 0 0; font-size: var(--console-body-size); }
	dt { font-weight: var(--console-panel-title-weight); }
	dd { margin: 0; color: var(--color-text-secondary); }
</style>
