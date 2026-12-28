<script lang="ts">
	/** The day page. Section order is config, which is the modularity story:
	 * reordering the page is a config edit, not a code change.
	 *
	 * Read-state lives here and touches nothing but appearance. The item set and
	 * its order are computed before any of it is consulted, which is what makes
	 * two readers at the same URL see the same page.
	 *
	 * Typing narrows this day without a download. Submitting the same field adds
	 * related stories from the bounded month search without replacing the filter.
	 */
	import DayNotice from '$lib/components/DayNotice.svelte';
	import DigestItemView from '$lib/components/DigestItem.svelte';
	import EmptyDay from '$lib/components/EmptyDay.svelte';
	import FilterBar from '$lib/components/FilterBar.svelte';
	import FoundStories from '$lib/components/FoundStories.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import ListenAll from '$lib/components/ListenAll.svelte';
	import SearchState from '$lib/components/SearchState.svelte';
	import StoryBoard from '$lib/components/stories/StoryBoard.svelte';
	import { developingStories } from '$lib/stories/describe-developing';
	import { readOtherStories, readStories, type Story } from '$lib/stories/read-stories';
	import { restoreAnchor, type DayStatus } from '$lib/assist/day';
	import { dayStamp } from '$lib/day-stamp.svelte';
	import { loadIndex, loadVectors } from '$lib/assist/index';
	import {
		cachedEncoder,
		DOWNLOAD_MB,
		DOWNLOAD_MB_ELSEWHERE,
		embedQuery,
		supported,
		type CachedEncoder
	} from '$lib/assist/loader';
	import { monthsBackFrom } from '$lib/assist/month';
	import {
		costNote,
		newSearch,
		NO_SCOPE,
		scopeSentence,
		stateSentence,
		type SearchPhase,
		type SearchScope
	} from '$lib/assist/session';
	import type { SearchHit, SearchOutcome } from '$lib/assist/search';
	import { plural } from '$lib/format';
	import {
		deskCount,
		deskOf,
		filterNeedle,
		foldedMembers,
		fullCoverageStacks,
		indexDay,
		orderByTime,
		publishedStoryCount,
		revealed,
		sectionsForPage,
		shortlist,
		type FoldedCoverage
	} from '$lib/day-shape';
	import type { ReaderUiConfig } from '$lib/server/config';
	import type { DayForPage, DigestLead, DigestViewItem } from '$lib/payload/types';
	import { trackUtcDay } from '$lib/track-utc-day';
	import { findHotPill, type HotPills } from '$lib/data/load-hot-stories';
	import { describeStory } from '$lib/speech/describe-story';
	import { LISTENING, type Listening } from '$lib/speech/listening-context';
	import { forgetAll, loadHideRead, loadRead, markRead, setHideRead } from '$lib/readstate';
	import { getContext, onMount, tick, untrack } from 'svelte';

	let {
		day,
		fallbackTotal = null,
		vertical = null,
		datePrefix = '',
		settled = true,
		status = 'ready',
		live = false,
		seededStories = null,
		ui,
		hot
	}: {
		day: DayForPage;
		fallbackTotal?: number | null;
		vertical?: string | null;
		datePrefix?: string;
		/** Whether the list in hand is everything this page will ever hold. False
		 * while a reading route is still fetching the stories past its seed, which
		 * is the one moment a story that is on its way looks like a story that was
		 * never here. */
		settled?: boolean;
		status?: DayStatus;
		/** The newest published day, whose stories may still be moving. */
		live?: boolean;
		/** The home page's top and developing stories as the build read them, until the
		 * whole day arrives: its seed holds the leads but not every report of them. */
		seededStories?: { stories: Story[]; earlier: Story[]; developing: Story[] } | null;
		ui: ReaderUiConfig;
		/** Which stories are marked hot. Only the home page passes them. */
		hot?: HotPills;
	} = $props();

	let query = $state('');
	const editionDate = $derived(day.date);
	// Static markup keeps the full date until the mounted reader knows UTC today.
	let todayUtc = $state<string | null>(null);
	let read = $state(new Set<string>());
	let hideRead = $state(false);
	let shownCount = $state(0);
	let added = $state(0);
	let cleared = $state(false);
	const loading = $derived(status === 'loading' || status === 'slow');
	/** The story a reader's own address named, or the empty string.
	 *
	 * Read here rather than passed in, because the pager is the only thing that
	 * can reach it: a browser honours a fragment once and a story past the first
	 * page is not an element when it looks, so the reader lands at the top of the
	 * day with nothing focused. Empty on the server, so a prerendered document is
	 * exactly what it always was.
	 */
	let wanted = $state('');
	/** The last fragment already scrolled to. Deliberately not `$state`: it stops
	 * the page yanking itself back to the same story every time the list is
	 * re-derived, and nothing renders it. */
	let restored = '';

	const PAGE = 12;
	const FILTER_ID = 'page-filter';

	/** What the two origins cost. Both figures live in `assist/loader`, beside
	 * the code that fetches them; the words that print them are in `session`. */
	const COST = { here: DOWNLOAD_MB, elsewhere: DOWNLOAD_MB_ELSEWHERE };

	/** How wide and how close a question reaches, straight off `config/`.
	 *
	 * **A define, because this route has no server.** A dated URL is one shell
	 * with a universal load, so there is no `+page.server.ts` to read
	 * `assistConfig()` and hand it down - and the layout above every route may
	 * not carry it either, because whatever the layout returns is inlined into
	 * every prerendered document on the site including `/404`. `vite.config.ts`
	 * resolves it once per build out of the same reader the archive's load uses,
	 * so the four numbers ride only in the chunk that opens them
	 * (`docs/concepts/config.md`). No literal here (Guardrail #6). */
	const ASSIST = __ASSIST_CONFIG__;

	/** Ranked candidates from the current submission, before edition filtering. */
	let found = $state.raw<SearchOutcome | null>(null);
	let cancelSearch: (() => void) | null = null;
	let phase = $state<SearchPhase>({ name: 'offer' });
	let cached = $state<CachedEncoder>('unknown');
	/** True once the encoder has answered in this tab, which is the difference
	 * between "the download is done" and a price still to pay. Held here rather
	 * than read off the session, because a session is rebuilt when the reader
	 * walks into another month and the encoder is not. */
	let held = $state(false);
	let scope = $state<SearchScope>(NO_SCOPE);
	/** Whether this tab has asked its own disk about the encoder. Asked once, on
	 * the first keystroke, because it reads cache storage rather than the network
	 * and a reader who never types never pays for the question. */
	let askedDisk = false;
	/** The narrowed count, one settle behind the list. The list itself narrows on
	 * the keystroke; this is the number beside it, which would otherwise re-wrap
	 * the line under a reader's own hand on every letter (Susan, 2026-09-24).
	 * `ui.filter_settle_ms`, never a number written here (Guardrail #6). */
	let settledCount = $state(0);

	onMount(() => {
		const stopDayClock = trackUtcDay((date) => (todayUtc = date));
		hideRead = loadHideRead();
		const readHash = () => (wanted = window.location.hash.replace(/^#/, ''));
		readHash();
		window.addEventListener('hashchange', readHash);
		return () => {
			stopDayClock();
			window.removeEventListener('hashchange', readHash);
		};
	});

	// The header names the day on screen and when it was last published.
	$effect(() => {
		dayStamp.date = day.date;
		dayStamp.updatedAt = day.generated_at ?? null;
		return () => {
			dayStamp.date = null;
			dayStamp.updatedAt = null;
		};
	});

	// Marks are per digest date, and this component is reused when a reader moves
	// from one date to another on the same route. An effect re-reads on the way
	// in; `onMount` would leave the previous day's marks on the new day's page.
	$effect(() => {
		read = loadRead(day.date, ui.read_mark_days);
		cleared = false;
	});

	// Every story this page is about, before anything is folded. It is what a
	// publisher name may link to: a folded story is still on this page's list, so
	// the anchor's card can reach it and the pager can walk to it.
	const inScope = $derived(
		vertical ? day.items.filter((item) => deskOf(item) === vertical) : day.items
	);
	const needle = $derived(filterNeedle(query, ui.filter_min_chars));
	// The stories drawn behind another story's card. `wanted` is never one of them,
	// which is the whole reachability answer: a reader who followed a publisher
	// name, or any deep link, gets the story they asked for drawn, paged to and
	// focused. See `foldedMembers`.
	const folded = $derived(foldedMembers(inScope, ui.draw_same_story && needle === null, wanted));
	// The order the reader gets, decided before read-state is consulted. Newest
	// first by the time on the item, which is a re-order and never a filter: the
	// set here is the set the payload published, and the day's own view of what
	// matters is in the leading block rather than in this order. `orderByTime` is
	// idempotent, so a document whose seed the build already ordered pays for it
	// once and a fetched day is ordered the same way when it lands.
	const scoped = $derived(
		orderByTime(
			folded.size > 0 ? inScope.filter((item) => !folded.has(item.item_id)) : inScope
		)
	);
	// Every address a publisher name on this page may point at. A group can straddle
	// two desks, so on a topic route one half of it can be on another page - and a
	// name linking to a card this page does not hold is a link to nothing. It is not
	// lost either way: `also_covered_by` is the whole count, so a name dropped here
	// is still in the remainder the card prints.
	const onPage = $derived(new Set(inScope.map((item) => item.item_id)));
	const fullStacks = $derived(
		ui.draw_same_story ? fullCoverageStacks(inScope) : new Map<string, FoldedCoverage[]>()
	);
	function stackOf(item: DigestViewItem): FoldedCoverage[] {
		if (!ui.draw_same_story) return [];
		const derived = fullStacks.get(item.item_id);
		const seeded = (item.covered_by ?? []).filter((one) => onPage.has(one.item_id));
		if (!derived || derived.length < seeded.length) return seeded;
		return derived;
	}
	const desks = $derived(sectionsForPage(day) ?? []);
	const published = $derived(publishedStoryCount(day.runs) ?? fallbackTotal);
	// A section count is not the All count, even when the day holds only one section.
	const total = $derived.by(() => {
		if (vertical) {
			const ref = desks.find((entry) => entry.id === vertical);
			return ref ? deskCount(ref) : settled ? inScope.length : null;
		}
		return published;
	});
	// The day's searchable text, lowercased, and every story's place in it.
	// Derived from `scoped` rather than captured, so when a reading route's fetch
	// lands the whole day is re-indexed and the filter runs over all of it - an
	// index taken once at mount would narrow the document's seed for ever. It is
	// NOT derived from the needle, which is the point: a reader types letters far
	// more often than the day changes.
	const index = $derived(indexDay(scoped));
	// A current edition signals what is new and still moving.
	const isLive = $derived(live || editionDate === todayUtc);
	// Chosen over the whole published day, so a filter or a hide only drops cards.
	const developingAll = $derived(
		vertical === null
			? developingStories(
					seededStories?.developing ?? readOtherStories(day, (day.leads ?? []).map((lead) => lead.item_id)),
					day.generated_at,
					isLive,
					ui.story_board
				)
			: []
	);
	// Every lead the day published, and every developing story, not the block the
	// page drew. `revealed` cuts it back to what is on screen; this is only where
	// they sit.
	const pinned = $derived(
		new Set([
			...[...(day.leads ?? []), ...(day.earlier_leads ?? [])].map((lead) => lead.item_id),
			...developingAll.map((entry) => entry.story.item_id)
		])
	);
	// One walk down the day for the four answers below it. Read state is passed
	// as null rather than an empty set when the reader is not hiding anything, so
	// the ordinary case does no lookups.
	const list = $derived(shortlist(index, needle, hideRead ? read : null, pinned, wanted));
	const filtering = $derived(needle !== null);
	const visible = $derived(list.visible);

	// The months a question may reach, derived from the day in the address rather
	// than from a published list: a dated route is one shell with a universal
	// load, so it can read no server data, and baking the archive's month list
	// into the reading bundle would grow it as the archive grows (Guardrail #12).
	//
	// Exactly `search_months` of them, and never the speculative extra the
	// archive takes when its newest shard is thin. The archive holds the list of
	// months that exist, so its extra shard is a real one; here it would be a
	// guess, and a guess that misses is a refused request on every search a
	// reader runs from a day page. What that costs the reader is reach: a search
	// early in a month covers few days. Only the archive covers the whole corpus.
	const months = $derived(monthsBackFrom(editionDate, ASSIST.search_months - 1));
	// One session per scope. Rebuilt when the months move, because a session holds
	// the shards it opened and a reader who walks from one month into another must
	// not be answered out of the month they left.
	const search = $derived.by(() => {
		void months;
		return newSearch(
			{ supported, loadIndex, loadVectors, embed: embedQuery },
			ASSIST
		);
	});
	const report = {
		onPhase: (next: SearchPhase) => (phase = next),
		onScope: (next: SearchScope) => (scope = next)
	};
	// The line under the panel, and the two tiers are the two shapes it takes.
	// Nothing at rest: a reading page that opens with a 36 MB advert above the
	// stories is furniture a reader who never searches pays for every day.
	const searchSentence = $derived(
		phase.name === 'offer'
			? costNote(COST)
			: stateSentence({ phase, held, cached, cost: COST })
	);
	// Show the download cost as soon as a query can be submitted, even before it
	// is long enough to filter the day.
	const searchShown = $derived(
		ui.show_filter &&
			(phase.name !== 'offer' || (query.trim() !== '' && !held && cached !== 'present'))
	);

	// The count settles behind the list rather than with it. `visible.length` is
	// read here so the timer restarts on every keystroke and only the last one
	// lands, which is what stops the line re-wrapping letter by letter.
	$effect(() => {
		const next = visible.length;
		const wait = setTimeout(() => (settledCount = next), ui.filter_settle_ms);
		return () => clearTimeout(wait);
	});

	async function ask() {
		if (query.trim() === '') return;
		clearSearch();
		const session = search;
		const cancel = () => session.stop(report);
		cancelSearch = cancel;
		const outcome = await session.ask(months, query, report);
		if (outcome === null || cancelSearch !== cancel) return;
		held = true;
		found = outcome;
	}

	function clearSearch() {
		cancelSearch?.();
		cancelSearch = null;
		found = null;
		scope = NO_SCOPE;
	}

	function dismissRelated() {
		clearSearch();
		document.getElementById(FILTER_ID)?.focus();
	}

	$effect(() => {
		void editionDate;
		void vertical;
		return clearSearch;
	});

	function onType() {
		clearSearch();
		// This device's own disk, never the network: the library caches every model
		// file it fetches under a same-origin key, so the answer is a lookup. Asked
		// on the first keystroke rather than on mount, so a reader who only reads
		// never asks it (`assist/loader.ts`).
		if (askedDisk) return;
		askedDisk = true;
		void cachedEncoder().then((state) => (cached = state));
	}

	// Chosen by the pipeline over the whole day and published on the payload.
	// The block only draws on the all-topics view: a topic route and a filter
	// both already have a subject, and a block whose leads sit outside what the
	// page is showing is a set of links that scroll to nothing. Resolved against
	// `visible` for the same reason - a lead a reader has hidden drops out of the
	// block rather than leaving a dead anchor behind.
	const showsLeads = $derived(vertical === null && !filtering);
	const onList = $derived(new Set(visible.map((item) => item.item_id)));
	const listedLeads = (leads: DigestLead[] | null | undefined) =>
		showsLeads ? (leads ?? []).map((lead) => lead.item_id).filter((id) => onList.has(id)) : [];
	const topIds = $derived(listedLeads(day.leads));
	const earlierIds = $derived(listedLeads(day.earlier_leads));
	const topStories = $derived(showsLeads ? (seededStories?.stories ?? readStories(day, topIds)) : []);
	const earlierStories = $derived(showsLeads ? (seededStories?.earlier ?? readStories(day, earlierIds)) : []);
	const developing = $derived(showsLeads ? developingAll.filter((entry) => onList.has(entry.story.item_id)) : []);
	// Today's leads are always drawn, so a card's headline lands. An earlier or
	// developing story joins only when the address asks for it: the stream is not
	// padded with them.
	const leading = $derived(
		new Set([
			...topIds,
			...[...earlierIds, ...developing.map((entry) => entry.story.item_id)].filter((id) => id === wanted)
		])
	);

	// The head of the published order, plus every lead. A lead is chosen across
	// the WHOLE day - measured 2026-09-01 on the 601-story day of 2026-08-31,
	// the five sat at positions 249, 285, 337, 344 and 493 - so a page holding
	// only the head is a block whose links land on nothing. The initial page
	// holds each lead once; later batches follow it without moving existing cards.
	//
	// And it reaches the story a reader's own address named. `/<date>/#<item id>`
	// is a published reader address, so a pager that stops at twelve makes every
	// story past the first page unaddressable - measured 2026-09-02 on the
	// 627-story day of 2026-09-01, 610 of 627 addresses landed the reader at the
	// top of the day with nothing focused. Nothing else sees this: `reach` is
	// zero with no fragment, so the server draws the same twelve it always drew
	// and so does every reader who followed an ordinary link. A lead is zero too,
	// because the line above already draws it - reaching for one would page the
	// whole stream down to its position for a click that never needed it. A
	// fragment naming a story this page is not showing is zero as well, which is
	// what `wantedRow` being -1 says.
	const reach = $derived(
		wanted === '' || leading.has(wanted) || list.wantedRow < 0 ? 0 : list.wantedRow + 1
	);
	const shown = $derived(Math.max(shownCount || PAGE, reach));
	const paged = $derived(revealed(visible, list.pinnedRows, leading, shown, PAGE));
	// The read-aloud queue is every story this list can draw, in the order it draws them.
	const queue = $derived(
		revealed(visible, list.pinnedRows, leading, visible.length, PAGE).map(describeStory)
	);
	// Counted against the day rather than the list in hand, because on a reading
	// route the list in hand is a seed. The progress total must not grow when
	// the fetch lands. `total` reads desk counts, so it is already
	// the truth about the day and it does not move. A filter, a hide or a fold
	// narrows the list on purpose, and then the list IS the promise: a fold takes
	// cards off the page that `total` still counts, so leaving the day's own number
	// as the floor would offer a reader stories the pager can never draw.
	const reachable = $derived(
		filtering || hideRead || folded.size > 0 ? visible.length : Math.max(visible.length, total ?? 0)
	);
	const remaining = $derived(Math.max(reachable - paged.length, 0));
	const complete = $derived(status === 'ready' && (total === null || inScope.length >= total));
	const caption = $derived(
		!filtering ? ''
			: complete ? `${settledCount} of ${plural(total ?? inScope.length, 'story', 'stories')} on this page.`
			: `${plural(settledCount, 'match', 'matches')} among stories loaded so far.`
	);
	const relatedHits = $derived.by(() => {
		if (found === null) return [];
		const exact = new Set(visible.map((item) => item.item_id));
		const seen = new Set<string>();
		const hits: SearchHit[] = [];
		for (const hit of found.hits) {
			if (hits.length >= ASSIST.result_limit) break;
			const { date, item_id } = hit.entry;
			// Use the edition's full shortlist, not just its first page. The
			// monthly index cannot tell which stories this view folds or hides.
			if (date === editionDate && (
				!complete || !index.at.has(item_id) || exact.has(item_id) || (hideRead && read.has(item_id))
			)) continue;
			const key = `${date}/${item_id}`;
			if (seen.has(key)) continue;
			seen.add(key);
			hits.push(hit);
		}
		return hits;
	});
	const relatedNote = $derived.by(() => {
		if (found === null) return '';
		const count = relatedHits.length > 0
			? `${plural(relatedHits.length, 'related story', 'related stories')} below.`
			: loading ? 'No additional related stories yet.' : 'No additional related stories found.';
		const dates = found.scope === '' ? '' : ` Searched ${found.scope} - ${plural(found.searched, 'story', 'stories')}.`;
		return count + dates + (found.partial ? ' Some editions could not be searched.' : '');
	});
	const ending = $derived(
		!complete || remaining > 0 ? null
			: vertical !== null || filtering || hideRead ? 'All matching stories shown'
			: folded.size > 0 ? 'All stories in this view shown'
			: 'End of this edition'
	);
	// A fragment naming a story this page never draws. The whole day rather than
	// what is visible, so a story the reader has hidden or filtered out is not
	// reported as absent - it is here, and the controls to bring it back are on
	// screen. A folded story is not absent either: it is excluded from the fold the
	// moment its own address names it, so by the time this is read its card is
	// drawn. Only once the list in hand is the whole list: a story still on its
	// way is not a story that was never here.
	const missing = $derived(settled && wanted !== '' && !index.at.has(wanted));
	const verticalNames = $derived(
		Object.fromEntries(desks.map((ref) => [ref.id, ref.display_name]))
	);

	// The pager has just drawn a story the browser already looked for and did not
	// find, so the fragment is honoured again now that the element exists. Once
	// per fragment: a reader who then hides what they have read must not be thrown
	// back up the page.
	$effect(() => {
		if (wanted === '' || list.wantedRow < 0 || restored === wanted) return;
		const target = wanted;
		void tick().then(() => {
			if (restoreAnchor(`#${target}`)) restored = target;
		});
	});

	function toggleHide() {
		hideRead = !hideRead;
		setHideRead(hideRead);
	}

	$effect(() => {
		void day.date;
		void vertical;
		void needle;
		void hideRead;
		shownCount = 0;
		added = 0;
	});

	async function loadMore() {
		const before = paged.length;
		const nextShown = shown + PAGE;
		const next = revealed(visible, list.pinnedRows, leading, nextShown, PAGE);
		const first = next[before];
		if (!first) return;
		const focused = document.activeElement;
		added = next.length - before;
		shownCount = nextShown;
		await tick();
		// A reader who moved away during rendering keeps their new focus.
		if (document.activeElement === focused || document.activeElement === document.body) {
			restoreAnchor(`#${first.item_id}`);
		}
	}

	// The voice reached a story the pager has not drawn; draw up to it without moving focus.
	async function reveal(id: string) {
		const drawn = (count: number) =>
			revealed(visible, list.pinnedRows, leading, count, PAGE).some((item) => item.item_id === id);
		let count = shown;
		while (count < visible.length && !drawn(count)) count += PAGE;
		if (count === shown) return;
		shownCount = count;
		await tick();
	}

	const listening = getContext<Listening | undefined>(LISTENING);
	$effect(() => {
		const view = { date: editionDate, stories: queue, reveal };
		return untrack(() => listening?.show(view));
	});

	function clearRead() {
		if (read.size === 0) return;
		read = forgetAll(day.date);
		hideRead = false;
		setHideRead(false);
		cleared = true;
	}

	// Stable section owners keep a focused search field mounted while the list changes.
	const showsBoard = $derived(topStories.length > 0 || developing.length > 0);
	const leadsAt = $derived(ui.sections.indexOf('leads'));
	const streamAt = $derived(ui.sections.indexOf('items'));
	// Section ownership follows configuration, not the filtered results: moving
	// the controls between render loops would replace the focused input.
	const split = $derived(leadsAt >= 0 && streamAt > leadsAt);
	const headBefore = $derived(split ? ui.sections.slice(0, leadsAt) : ui.sections);
	const headAfter = $derived(split ? ui.sections.slice(leadsAt + 1, streamAt) : []);
	const stream = $derived(split ? ui.sections.slice(streamAt) : []);
</script>

{#snippet closeStream(showProgress: boolean)}
	<div class="continuation" data-continuation aria-busy={loading}>
		{#if showProgress}
			{#if status === 'ready' && paged.length < visible.length}
				<button type="button" data-pager-scripted onclick={() => void loadMore()} class="load-more">
					Show more stories
					<Icon id="choice-list" size={18} />
				</button>
			{/if}
			{#if !ending && total !== null && reachable > 0}
				<span class="read-share" aria-hidden="true">
					<span style:inline-size="{Math.round((100 * paged.length) / reachable)}%"></span>
				</span>
			{/if}
			<p class="reading-progress" role="status">
				{#if added > 0}<span class="sr-only">{plural(added, 'more story', 'more stories')} shown. </span>{/if}
				{#if ending}
					<strong>{ending}</strong>
				{:else if total === null && !complete}
					Showing {plural(paged.length, 'story', 'stories')} loaded so far.
				{:else}
					Showing {paged.length} of {plural(reachable, 'story', 'stories')}
				{/if}
			</p>
		{/if}
	</div>
	{#if showProgress && remaining > 0}
		<noscript>
			<style>
				[data-pager-scripted][data-pager-scripted] {
					display: none;
				}
			</style>
			<p class="pager-noscript">{plural(remaining, 'more story needs', 'more stories need')} JavaScript.</p>
		</noscript>
	{/if}
{/snippet}

{#snippet top()}
	{#if showsBoard}
		<StoryBoard
			stories={topStories}
			earlier={earlierStories}
			{developing}
			leads={[...(day.leads ?? []), ...(day.earlier_leads ?? [])]}
			generatedAt={day.generated_at}
			live={isLive}
			sectionNames={verticalNames}
			knobs={ui.story_board}
			{hot}
		/>
	{/if}
{/snippet}

{#snippet part(section: string)}
	{#if section === 'notice'}
		<DayNotice {day} count={total} />
	{:else if section === 'leads'}
		{@render top()}
	{:else if section === 'topics' && (desks.length > 0 || ui.show_filter)}
		<FilterBar
			label="Sections and search"
			verticals={desks}
			active={vertical}
			total={published}
			pillsMax={ui.topic_pills_max}
			pillMoveMin={ui.pill_move_min}
			{datePrefix}
			bind:query
			fieldId={FILTER_ID}
			fieldLabel="Filter this page, or submit to find related stories"
			placeholder="Try 'India-EU trade deal'"
			showField={ui.show_filter}
			submitLabel="Search editions"
			submitVisible={query.trim().length > 0}
			onSubmit={() => void ask()}
			{onType}
			deskThinMax={ui.desk_thin_max}
			matchNote={ui.show_filter ? caption : ''}
			noscriptNote="Filtering and search need JavaScript."
		/>
		{#if searchShown}
			<SearchState
				{phase}
				sentence={searchSentence}
				scope={phase.name === 'working' ? scopeSentence(scope) : ''}
				surface="day"
				onStop={clearSearch}
				onRetry={() => void ask()}
			/>
		{/if}
		<div role="status">
			{#if relatedNote}
				<p class="mt-1 text-sm text-text-tertiary" data-related-note>{relatedNote}</p>
			{/if}
		</div>
	{:else if section === 'items'}
		{#if day.items.length === 0}
			<EmptyDay date={day.date} />
		{:else if list.matched === 0}
			<p class="py-12 text-base text-text-secondary">
				No matches for &ldquo;{query}&rdquo; {complete ? 'in this view' : 'among stories loaded so far'}.
			</p>
		{:else}
			{#if visible.length === 0}
				<p class="py-12 text-base text-text-secondary">
					{complete ? 'No unread stories in this view.' : 'No unread stories among those loaded so far.'}
				</p>
			{:else}
				<ListenAll count={queue.length} />
				{#each paged as item (item.item_id)}
					{@const section = deskOf(item)}
					<DigestItemView
						{item}
						numberFormat={ui.number_format}
						storyChartGeometry={ui.story_chart_geometry}
						chartTickDensity={ui.chart_tick_density}
						verticalName={section === null ? null : verticalNames[section]}
						showMark={ui.source_mark}
						stack={stackOf(item)}
						onDate={day.date}
						{todayUtc}
						{needle}
						read={read.has(item.item_id)}
						onRead={() => (read = markRead(item.item_id, read, day.date))}
						hot={findHotPill(hot, day.date, item.item_id)}
					/>
				{/each}
			{/if}
		{/if}
		{@render closeStream(visible.length > 0)}
		{#if read.size > 0 || cleared}
			<details class="reading-options">
				<summary>Reading options</summary>
				<div class="reading-actions">
					<label>
						<input type="checkbox" checked={hideRead} onchange={toggleHide} disabled={read.size === 0} />
						<span>Unread only</span>
					</label>
					<button type="button" onclick={clearRead} aria-disabled={read.size === 0}>
						Clear this edition's read marks
					</button>
				</div>
				<p class="reading-progress" role="status">{cleared && read.size === 0 ? 'Read marks cleared for this edition.' : ''}</p>
			</details>
		{/if}
		{#if relatedHits.length > 0}
			{#key found}
				<FoundStories
					hits={relatedHits}
					{day}
					{verticalNames}
					numberFormat={ui.number_format}
					storyChartGeometry={ui.story_chart_geometry}
					chartTickDensity={ui.chart_tick_density}
					onClear={dismissRelated}
					{hot}
				/>
			{/key}
		{/if}
	{/if}
{/snippet}

<div class="day" data-surface="reading">
	<div class="day-head">
		<!-- A link that named a story this page does not have. The region is here on
		     every page, empty ones included: a live region has to be in the document
		     before its text changes or nothing announces it. Silence was the old
		     answer - the reader was dropped at the top of the day with no story
		     focused and nothing said. -->
		<div aria-live="polite" data-anchor-missing={missing ? 'yes' : 'no'}>
			{#if missing}
				<p class="pb-4 text-sm text-text-secondary">
					The story that link names is not on this page.
				</p>
			{/if}
		</div>
		{#each headBefore as section (section)}
			{@render part(section)}
		{/each}
	</div>
	<style>
		.continuation {
			display: flex;
			flex-direction: column;
			align-items: center;
			gap: var(--space-3);
			margin-block-start: var(--space-5);
			text-align: center;
		}
		.read-share {
			display: block;
			inline-size: min(13.75rem, 60vw);
			block-size: var(--space-1);
			overflow: hidden;
			border-radius: var(--radius-full);
			background: var(--color-rule);
		}
		.read-share span {
			display: block;
			block-size: 100%;
			border-radius: inherit;
			background: var(--gradient-wordmark);
		}
		.reading-options {
			margin-block-start: var(--space-2);
			margin-inline: var(--story-text-inset) var(--story-card-padding);
		}
		.reading-options summary {
			inline-size: fit-content;
			min-block-size: var(--space-7);
			padding-block: var(--space-3);
			color: var(--color-text-secondary);
			font-size: var(--text-sm);
			line-height: var(--leading-sm);
			cursor: pointer;
		}
		.reading-options summary:hover { color: var(--color-accent-strong); }
		.reading-progress, .pager-noscript {
			margin: 0;
			color: var(--color-text-secondary);
			font-size: var(--text-sm);
			line-height: var(--leading-sm);
		}
		.reading-progress strong {
			color: var(--color-text);
			font-weight: 600;
		}
		.pager-noscript {
			margin-block-start: var(--space-2);
			padding-inline-start: var(--story-text-inset);
		}
		.load-more, .reading-actions > * {
			display: inline-flex;
			align-items: center;
			gap: var(--space-2);
			min-block-size: var(--space-7);
			border-radius: var(--radius-md);
			cursor: pointer;
		}
		.load-more {
			justify-content: center;
			padding: var(--space-2) var(--space-4) var(--space-2) var(--space-5);
			border-radius: var(--radius-full);
			background: var(--color-accent);
			color: var(--color-on-accent);
			font-size: var(--text-base);
			line-height: var(--leading-base);
			font-weight: 600;
		}
		.load-more:hover {
			background: var(--color-accent-strong);
		}
		.reading-actions {
			display: flex;
			flex-wrap: wrap;
			column-gap: var(--space-2);
		}
		.reading-actions > * {
			color: var(--color-text-secondary);
			font-size: var(--text-sm);
			line-height: var(--leading-sm);
		}
		.reading-actions button { padding-inline: var(--space-2); }
		.reading-actions input {
			flex: none;
			inline-size: var(--space-4);
			block-size: var(--space-4);
			accent-color: var(--color-accent);
			cursor: inherit;
		}
		.reading-actions :is(label:not(:has(:disabled)), button[aria-disabled='false']):hover {
			background: var(--tint-accent);
			color: var(--color-accent);
		}
		.reading-actions :is(label:has(:disabled), button[aria-disabled='true']) {
			color: var(--color-text-tertiary);
			cursor: default;
		}
	</style>

	{#if split}
		{#if showsBoard}
			<div class="day-aside">
				{@render top()}
			</div>
		{/if}
		<div class="day-head">
			{#each headAfter as section (section)}
				{@render part(section)}
			{/each}
		</div>
		<div class="day-stream">
			{#each stream as section (section)}
				{@render part(section)}
			{/each}
		</div>
	{/if}
</div>
