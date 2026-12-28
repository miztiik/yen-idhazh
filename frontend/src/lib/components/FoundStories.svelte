<script lang="ts">
	/** Draw the related stories that a submitted search adds to the edition.
	 * Reuse the open edition and fetch only the other dates selected for display.
	 * The indexed title, date and topic stay visible when a day cannot be read.
	 */
	import { base } from '$app/paths';
	import DigestItemView from '$lib/components/DigestItem.svelte';
	import { itemOf, loadDay } from '$lib/assist/day';
	import { findHotPill, type HotPills } from '$lib/data/load-hot-stories';
	import { shortDate } from '$lib/format';
	import { storyHref } from '$lib/links';
	import { sectionLabel } from '$lib/payload/desks';
	import { hasCurrentLabels } from '$lib/payload/project';
	import type { SearchHit } from '$lib/assist/search';
	import type { DayForPage } from '$lib/payload/types';
	import type { NumberFormatConfig } from '$lib/number-format';
	import type { StoryChartGeometryConfig } from '$lib/server/config';
	import { onDestroy } from 'svelte';

	let {
		hits,
		day,
		verticalNames,
		numberFormat,
		storyChartGeometry,
		chartTickDensity,
		onClear,
		hot
	}: {
		hits: SearchHit[];
		day: DayForPage;
		verticalNames: Record<string, string>;
		numberFormat: NumberFormatConfig;
		storyChartGeometry: StoryChartGeometryConfig;
		chartTickDensity: number;
		onClear: () => void;
		/** Which stories are marked hot. Only the home page passes them. */
		hot?: HotPills;
	} = $props();

	let days = $state.raw<Record<string, DayForPage | null>>({});
	const requested = new Set<string>();
	let active = true;
	onDestroy(() => (active = false));

	// This list is keyed by the submission. A day delivered after it closes
	// can still be cached by the loader, but no longer updates these cards.
	$effect(() => {
		const current = day.date;
		for (const { entry } of hits) {
			const { date } = entry;
			if (date === current || requested.has(date)) continue;
			requested.add(date);
			void loadDay(date).then((payload) => {
				if (active) days = { ...days, [date]: payload };
			});
		}
	});
</script>

<section aria-labelledby="related-stories-heading" data-day-found>
	<div class="head">
		<h2 id="related-stories-heading" class="text-lg font-semibold text-text">Related stories</h2>
		<button type="button" onclick={onClear} class="text-sm text-accent hover:underline" data-day-found-clear>
			Hide related stories
		</button>
	</div>

	<ul data-day-found-rows>
		{#each hits as hit (`${hit.entry.date}-${hit.entry.item_id}`)}
			{@const sourceDay = hit.entry.date === day.date ? day : days[hit.entry.date] ?? null}
			{@const item = itemOf(sourceDay, hit.entry.item_id)}
			{@const href = storyHref(base, hit.entry.date, hit.entry.item_id)}
			{@const legacy = hit.entry.vertical}
			<li data-day-found-date={hit.entry.date}>
				{#if item}
					<DigestItemView
						{item}
						{numberFormat}
						{storyChartGeometry}
						{chartTickDensity}
						level={3}
						showVertical={hasCurrentLabels(item)}
						showMark={false}
						editionAnchor={false}
						day={{ date: hit.entry.date, href }}
						hot={findHotPill(hot, hit.entry.date, hit.entry.item_id)}
					/>
				{:else}
					<p class="border-b border-rule py-3">
						<a {href} class="text-lg text-accent hover:underline">{hit.entry.title}</a>
						<span class="mt-1 block text-sm text-text-tertiary">
							{shortDate(hit.entry.date)}{#if legacy}
								&mdash; {sectionLabel(legacy, verticalNames[legacy])}
							{/if}
						</span>
					</p>
				{/if}
			</li>
		{/each}
	</ul>
</section>

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-2) var(--space-4);
		margin-block: var(--space-5) var(--space-3);
	}
</style>
