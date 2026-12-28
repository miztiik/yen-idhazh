<script lang="ts">
	/** The front page: the newest day, seeded into the document and then filled in.
	 *
	 * **It carried the whole day inline until 2026-09-10.** The reason given was
	 * that `/` stayed readable with no script, and it did not - see the
	 * measurement in [+page.server.ts](+page.server.ts). What it actually shipped
	 * a script-free reader was most of a day they could not reach and a pager
	 * that did nothing.
	 *
	 * **Three things make this different from a dated URL, and all three are why
	 * `/` is still prerendered.** It is one document per build rather than one per
	 * published day, so it costs the site nothing that grows. It is the address a
	 * stranger meets first, so its seed and its leading block are in the first
	 * bytes rather than a request away. And when the fetch fails the reader is not
	 * left with a headline and a button: the seed is on screen and the footer
	 * still links to the previous published edition and archive.
	 *
	 * **The seed holds the day's leads**, so the two-column layout is decided in
	 * the prerendered document. Without that the aside arrives with the fetch, the
	 * grid changes mode under the reader, and every card on screen re-wraps.
	 */
	import { restoreAnchor, watchDay, type DayStatus } from '$lib/assist/day';
	import DigestList from '$lib/components/DigestList.svelte';
	import EmptyDay from '$lib/components/EmptyDay.svelte';
	import PayloadState from '$lib/components/PayloadState.svelte';
	import { loadHotPills, type HotPill } from '$lib/data/load-hot-stories';
	import { olderEdition, publishedStoryCount } from '$lib/day-shape';
	import { longDate } from '$lib/format';
	import type { DayForPage } from '$lib/payload/types';
	import { tick } from 'svelte';

	let { data } = $props();

	/** The whole day, once it is in hand. Null until then, and after a failure. */
	let arrived = $state.raw<{ day: DayForPage; fallbackTotal: number | null } | null>(null);
	let reported = $state<DayStatus>('loading');

	const day = $derived(arrived?.day ?? data.day);
	const fallbackTotal = $derived(arrived === null ? data.seedFallbackTotal : arrived.fallbackTotal);

	/** How much of the day is on screen against how much it published, in the
	 * day's own units. `PayloadState` formats nothing, so the sentence is built
	 * here - and it is only true to say when both numbers are known. */
	const published = $derived(publishedStoryCount(day?.runs) ?? fallbackTotal);
	const shortfall = $derived(
		published !== null && (day?.items.length ?? 0) < published
			? `${day?.items.length ?? 0} of ${published} stories arrived.`
			: undefined
	);

	let watcher: AbortController | null = null;

	function fetchDay(date: string, again: boolean) {
		watcher?.abort();
		const controller = new AbortController();
		watcher = controller;
		watchDay(date, {
			slowMs: data.ui.payload_slow_ms,
			again,
			signal: controller.signal,
			onStatus: (next, whole, fallbackTotal) => {
				if (whole === null) {
					reported = next;
					return;
				}
				const held = arrived?.day ?? data.day;
				if (held !== null && olderEdition(whole, held)) {
					reported = 'unreachable';
					return;
				}
				reported = next;
				arrived = { day: whole, fallbackTotal };
				// A browser honours a fragment once, at load. A story the reader's
				// address named may only have arrived now.
				void tick().then(() => restoreAnchor());
			}
		});
	}

	// Keyed on the date the document was built with. `/` is one document, so this
	// runs once - the cleanup is here because a reader who navigates away mid
	// flight should not have the day delivered onto a page they left.
	$effect(() => {
		const date = data.day?.date;
		if (!date) return;
		arrived = null;
		fetchDay(date, true);
		return () => {
			watcher?.abort();
			watcher = null;
		};
	});

	/** Which of the day's stories the committed hot list marks, once read. */
	let hot = $state.raw<ReadonlyMap<string, HotPill>>(new Map());

	$effect(() => {
		const date = data.day?.date;
		if (!date) return;
		const controller = new AbortController();
		void loadHotPills(date, controller.signal).then((pills) => {
			if (!controller.signal.aborted) hot = pills;
		});
		return () => controller.abort();
	});
</script>

<svelte:head>
	<title>{data.ui.site_title}</title>
	<meta name="description" content={data.ui.tagline} />
</svelte:head>

<div data-surface="reading">
	{#if day}
		<DigestList
			{day}
			{fallbackTotal}
			datePrefix="{day.date}/"
			settled={reported === 'ready'}
			status={reported}
			live
			seededStories={arrived === null ? data.topStories : null}
			ui={data.ui}
			{hot}
		/>
		<PayloadState
			status={reported}
			holding={true}
			{shortfall}
			day={longDate(day.date)}
			onRetry={() => fetchDay(day.date, true)}
		/>
	{:else}
		<EmptyDay date={data.today} />
	{/if}
</div>
