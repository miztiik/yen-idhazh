<script lang="ts">
	/** Show which publishers and feeds account for one recorded source loss reason. */
	import { rankedGeometry } from '$lib/charts/d3/rankedList';
	import { rank } from '$lib/charts/rank';
	import { grouped } from '$lib/charts/series';
	import { SEGMENT_PALETTE, type ChartToken } from '$lib/charts/theme';
	import RankedList from '$lib/components/RankedList.svelte';
	import type { ChartConfig } from '$lib/server/config';
	import type { Answer } from '../record';
	import { percent } from '../slot-mix';
	import type { ActiveFeed } from './active-feeds';
	import type { SourceOffer } from './article-evidence';
	import CurationTrend from './CurationTrend.svelte';
	import { indexArticleLosses, rankArticleLosses } from './rank-article-losses';

	let { answer, notes, chart, dates, outcomes, feeds, publishers, limit, onFeedSelect }: {
		answer: Answer; notes: readonly string[]; chart: ChartConfig;
		dates: readonly string[]; outcomes: readonly SourceOffer[]; feeds: readonly ActiveFeed[];
		publishers: Readonly<Record<string, string>>; limit: number; onFeedSelect: (id: string) => void;
	} = $props();
	const id = 'article-loss-publishers';
	let requestedReason = $state('');
	let expanded = $state<string | null>(null);
	const index = $derived(indexArticleLosses(outcomes));
	const catalog = $derived(new Map(feeds.map((feed) => [feed.id, feed])));
	const reason = $derived(index.byReason.has(requestedReason) ? requestedReason : '');
	const matches = $derived(index.byReason.get(reason) ?? index.losses);
	const view = $derived(rankArticleLosses(matches, catalog, limit));
	const slots = $derived(dates.map((date) => ({ date, key: date, runId: null })));
	const leaders = $derived(view.leaders.map((publisher, rank) => ({
		...publisher, name: publishers[publisher.id] ?? publisher.id, token: SEGMENT_PALETTE[rank] ?? '--chart-measure' as const
	})));
	const parts = $derived(leaders.map(({ name, token, days }) => ({
		label: name, token, values: dates.map((date) => index.measuredDays.has(date) ? days.get(date) ?? 0 : null)
	})));
	const unmatchedPublishers = $derived(view.unmapped.reduce((sum, [, count]) => sum + count, 0));
	const count = (value: number) => grouped(value, chart.number_format);
	const empty = $derived(index.measuredDays.size === 0 ? 'No comparable article offers were recorded.'
		: matches.length === 0 ? 'No source losses match this reason.' : 'No matching losses have a publisher in the source list.');
</script>

{#snippet chooseReason()}
	<label class="reason-picker">
		<span>Loss reason</span>
		<select data-console-select value={reason} disabled={index.reasons.length === 0}
			onchange={(event) => { requestedReason = event.currentTarget.value; expanded = null; }}>
			<option value="">All source losses</option>
			{#each index.reasons as [label] (label)}
				<option value={label}>{label}</option>
			{/each}
		</select>
	</label>
{/snippet}

{#snippet feedList(rows: readonly [string, number][], caption: string, token: ChartToken)}
	{@const ranked = rankedGeometry(rank(rows.map(([key, value]) => ({
		key, value, row: { label: catalog.get(key)?.label ?? key, value: count(value) }
	})), rows.length))}
	<RankedList {caption} {token} geometry={ranked} maxText={`${count(ranked.max)} losses`}
		onSelect={onFeedSelect}
		unmeasuredNote="Feed loss evidence is unavailable."
		emptyNote="No feeds recorded for this reason." />
{/snippet}

<CurationTrend {id} anchor={id} title="Source losses by publisher" {answer} {notes} {slots} {parts} {chart} {empty}
	actions={chooseReason}
	note="Lost offers attributed to the source across active feeds, not all article failures."
	facts={dates.map((date) => index.measuredDays.has(date)
		? [{ label: 'All matching losses', value: count(view.byDay.get(date) ?? 0) }] : [])}
	help={[`Choose a recorded reason to see up to ${limit} publishers with the most lost offers in the window. Counts are by closed UTC day; the table uses the whole window. Select a publisher to see its feeds.`,
		'One offer is one article address per feed and day. A published offer is never counted as a loss. An offer can match more than one reason, but counts once for any filter.',
		'Publishers use the current source list. Share is of all matching losses, including publishers outside the chart and offers without a publisher. For rate-limited downloads and other planner failures not charged to a source, see Article failures by reason.']}>
	{#snippet footer()}
		{#if leaders.length > 0}
			<table>
				<caption>Top publishers across the window</caption>
				<thead><tr><th scope="col">Publisher</th><th scope="col">Losses</th><th scope="col">Share</th><th scope="col">Feeds</th></tr></thead>
				<tbody>
					{#each leaders as publisher (publisher.id)}
						{@const open = expanded === publisher.id}
						<tr>
							<th scope="row">
								<button type="button" class="publisher" aria-expanded={open}
									aria-controls={open ? 'article-loss-feeds' : undefined}
									onclick={() => { expanded = open ? null : publisher.id; }}>
									<span class="swatch" aria-hidden="true" style:--swatch={`var(${publisher.token})`}></span>
									<span>{publisher.name}</span>
									<span class="reveal" aria-hidden="true">{open ? '-' : '+'}</span>
								</button>
							</th>
							<td class="tabular-nums">{count(publisher.total)}</td>
							<td class="tabular-nums">{percent(100 * publisher.total / matches.length)}</td>
							<td class="tabular-nums">{count(publisher.feeds.length)}</td>
						</tr>
						{#if open}
							<tr>
								<td colspan="4" class="feed-list" id="article-loss-feeds">
									{@render feedList(publisher.feeds, `Affected feeds from ${publisher.name}`, publisher.token)}
								</td>
							</tr>
						{/if}
					{/each}
				</tbody>
			</table>
		{/if}
		{#if unmatchedPublishers > 0}
			<details>
				<summary>{count(unmatchedPublishers)} losses without a publisher</summary>
				{@render feedList(view.unmapped, 'Affected feeds without a publisher', '--chart-axis')}
			</details>
		{/if}
	{/snippet}
</CurationTrend>

<style>
	.reason-picker { display: grid; gap: var(--space-1); min-inline-size: 0; color: var(--color-text-secondary); font-size: var(--console-small-size); }
	table { width: 100%; margin-top: var(--space-4); border-collapse: collapse; font-size: var(--console-body-size); }
	caption { text-align: left; font-weight: var(--console-panel-title-weight); margin-bottom: var(--space-1); }
	th, td { padding: var(--space-1) var(--space-2); border-bottom: 1px solid var(--color-rule); text-align: right; }
	th:first-child { padding-inline-start: 0; text-align: left; }
	thead { color: var(--color-text-secondary); }
	.publisher {
		display: inline-flex; gap: var(--space-2); align-items: center; min-block-size: var(--console-panel-action);
		max-inline-size: 100%; padding: 0; text-align: left; overflow-wrap: anywhere;
		color: var(--color-text); border: 0; background: none;
	}
	.swatch { flex: none; inline-size: var(--space-2); block-size: var(--space-2); border-radius: var(--radius-full); background: var(--swatch); }
	.reveal { color: var(--color-text-secondary); }
	.feed-list { padding: var(--space-2); text-align: left; background: var(--color-surface-sunken); }
	details { margin-top: var(--space-3); font-size: var(--console-small-size); }
	summary { color: var(--color-text-secondary); cursor: pointer; }
</style>
