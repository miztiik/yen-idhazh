<script lang="ts">
	/** Which sources failed to supply their articles, and how long did fetching take? */
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { useTelemetryGeneration, useWindowChoice } from '$lib/console/window-slot';
	import { panelSourceNotes } from '$lib/console/source-notes';
	import { consoleKnobs, routeConsole, routeKnobs, routePolarity } from '$lib/console/route-console';
	import { rangeFor, routeReach, retryAsks, type PanelQuery, type Range, type RouteReach } from '$lib/console/queries/window';
	import { coalesceLedgerQueries, type CoalescedAsk } from '$lib/console/coalesce-ledger-queries';
	import { panelReadQueries, providePanelControls } from '$lib/console/panel-controls';
	import { refreshPanelQueries } from '$lib/console/refresh-panel-queries';
	import { feedHealthQuery, feedsFailedQuery, fetchTimeQuery, topVoicesQuery } from '$lib/console/queries/voices';
	import { readSession } from '$lib/data/read-session';
	import type { LedgerReach } from '$lib/data/ledger-reach';
	import { coverageNotes, evidenceOf, rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import { feedInput, recordReadOf, rowSpan } from '$lib/console/voices/feed-record';
	import { articleFetchesWaiting, feedFailureRanges, feedsFailed, feedReadNotes, observedFeedDates } from '$lib/console/voices/feeds-failed';
	import { feedFailurePreview } from '$lib/console/voices/feed-failure-preview';
	import { fetchTime } from '$lib/console/voices/fetch-time';
	import { useArticleMix } from '$lib/console/voices/article-mix.svelte';
	import { feedHealthChart } from '$lib/console/voices/failing-feed-counts';
	import { useFeedHealthMix } from '$lib/console/voices/feed-health-mix.svelte';
	import { topVoicesChart } from '$lib/console/voices/top-voices';
	import { voicesTabHref, voicesTabs } from '$lib/console/voices/tabs';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import FeedsFailedPanel from '$lib/console/voices/FeedsFailedPanel.svelte';
	import FetchTimePanel from '$lib/console/voices/FetchTimePanel.svelte';
	import MixPanel from '$lib/console/voices/MixPanel.svelte';

	let { data } = $props();
	const console = consoleKnobs();
	const [group] = routeConsole('voices').panel_groups;
	const knobs = routeKnobs('voices', ['article_fails_marked', 'article_fails_named', 'feed_preview_rows', 'top_voices']);
	const polarity = routePolarity('voices', ['top-voices', 'feed-health']);
	const floor = console.min_attempts_for_rate;
	const tabs = voicesTabs(base);
	const choice = useWindowChoice();
	const telemetryGeneration = useTelemetryGeneration();
	const windowDays = $derived(choice.days);
	let ready = $state(false);
	let reach = $state<RouteReach | null>(null);
	let recordLedger = $state.raw<LedgerReach | null>(null);
	let topAnswer = $state.raw<Answer>('pending');
	let recordAnswer = $state.raw<Answer>('pending');
	let comparedAnswer = $state.raw<Answer>('pending');
	let feedsAnswer = $state.raw<Answer>('pending');
	let laterAnswer = $state.raw<Answer>({ state: 'quiet' });
	let fetchAnswer = $state.raw<Answer>('pending');
	let topSpan = $state<Range | null>(null);
	let recordSpan = $state<Range | null>(null);
	let comparedSpan = $state<Range | null>(null);
	let span = $state<Range | null>(null);
	let laterSpan = $state<Range | null>(null);
	let fetchSpan = $state<Range | null>(null);
	let epoch = 0;
	let ticketSeq = 0;
	const askTicket = new Map<string, number>();
	let session: symbol | null = null;
	const answers = $derived([topAnswer, recordAnswer, comparedAnswer, feedsAnswer, laterAnswer, fetchAnswer]);
	const busy = $derived(answers.includes('pending'));
	const mix = useArticleMix(() => ({ answer: topAnswer, range: topSpan }), floor, () => data.chart);
	const topVoices = $derived(topVoicesChart(mix.view.slots, knobs.top_voices, floor));
	const feedHealth = useFeedHealthMix(() => ({
		answer: recordAnswer, range: recordSpan, mounted: ready,
		built: windowDays === console.default_window_days ? data.feedSlots : null
	}), floor, () => data.chart);
	const feedChart = $derived(feedHealthChart(feedHealth.view.slots));
	const record = $derived(recordLedger === null ? null : recordReadOf(recordLedger, recordAnswer));
	const input = $derived(record === null ? null : feedInput([...rowsOf(recordAnswer), ...rowsOf(comparedAnswer)], record));
	const fallback = $derived(input === null ? data.preview
		: feedFailurePreview(input, data.publishedOn, windowDays, knobs.feed_preview_rows));
	const feedWindow = $derived(fallback.state === 'read' ? fallback : null);
	const waiting = $derived(input === null ? null
		: articleFetchesWaiting(observedFeedDates(input), [...rowsOf(feedsAnswer), ...rowsOf(laterAnswer)]));
	const comparedState = $derived(stateOf(comparedAnswer));
	const failed = $derived(input === null || (comparedState !== 'ready' && comparedState !== 'quiet') ||
		feedsAnswer === 'pending' || feedsAnswer.state !== 'ok' || span === null || feedWindow === null
		? null : feedsFailed(input, rowsOf(feedsAnswer), span, feedWindow, console.feed_rows,
			knobs.article_fails_marked, knobs.article_fails_named));
	const times = $derived(fetchTime(rowsOf(fetchAnswer), console.source_rows, data.number_format));
	const articleState = $derived(recordAnswer === 'pending' || comparedAnswer === 'pending' ? 'loading'
		: span === null && laterSpan !== null && feedsAnswer !== 'pending'
			? laterAnswer !== 'pending' && laterAnswer.state === 'ok' ? 'quiet' : stateOf(laterAnswer)
			: stateOf(feedsAnswer));
	const failureNotes = $derived([...new Set([...evidenceOf(feedsAnswer, span), ...evidenceOf(laterAnswer, laterSpan),
		...coverageNotes(recordAnswer), ...coverageNotes(comparedAnswer)])]);
	const sourceNotes = $derived([
		...panelSourceNotes(topVoicesQuery.ledger, topAnswer, topSpan),
		...panelSourceNotes(feedHealthQuery.ledger, recordAnswer, recordSpan),
		...panelSourceNotes(feedHealthQuery.ledger, comparedAnswer, comparedSpan),
		...panelSourceNotes(feedsFailedQuery.ledger, feedsAnswer, span),
		...panelSourceNotes(feedsFailedQuery.ledger, laterAnswer, laterSpan),
		...panelSourceNotes(fetchTimeQuery.ledger, fetchAnswer, fetchSpan)
	]);

	onMount(() => {
		ready = true;
		return () => { epoch++; };
	});
	$effect(() => {
		const days = windowDays;
		telemetryGeneration();
		if (ready) untrack(() => { void ask(false, days); });
	});
	async function ask(retry = false, days = windowDays) {
		const current = readSession();
		if (session !== current) retry = false;
		session = current;
		if (!retry) {
			epoch += 1;
			reach = null;
			recordLedger = null;
		}
		const runEpoch = epoch;
		const needTop = !retry || stateOf(topAnswer) === 'unreachable';
		const needRecord = !retry || stateOf(recordAnswer) === 'unreachable';
		const needCompared = !retry || stateOf(comparedAnswer) === 'unreachable';
		const needFeeds = !retry || stateOf(feedsAnswer) === 'unreachable';
		const needLater = !retry || stateOf(laterAnswer) === 'unreachable';
		const needFetch = !retry || stateOf(fetchAnswer) === 'unreachable';
		if (retry) retryAsks([
			...(needTop ? [topVoicesQuery] : []), ...(needRecord || needCompared ? [feedHealthQuery] : []),
			...(needFeeds || needLater ? [feedsFailedQuery] : []), ...(needFetch ? [fetchTimeQuery] : [])
		]);
		const tickets = new Map<Slot, number>();
		const claim = (slot: Slot) => {
			const ticket = ++ticketSeq;
			tickets.set(slot, ticket);
			askTicket.set(slot, ticket);
		};
		if (needTop) { claim('top'); topAnswer = 'pending'; }
		if (needRecord) { claim('record'); recordAnswer = 'pending'; }
		if (needCompared) { claim('compared'); comparedAnswer = 'pending'; }
		if (needFeeds) { claim('feeds'); feedsAnswer = 'pending'; }
		if (needLater) { claim('later'); laterAnswer = 'pending'; }
		if (needFetch) { claim('fetch'); fetchAnswer = 'pending'; }
		const active = (slot?: Slot) => runEpoch === epoch && current === readSession() &&
			(slot === undefined || askTicket.get(slot) === tickets.get(slot));
		const [found, feedFound] = await Promise.all([
			routeReach([feedsFailedQuery.ledger]), routeReach([feedHealthQuery.ledger])
		]);
		if (!active()) return;
		reach = found;
		const feedReach = feedFound.ledgers[feedHealthQuery.ledger] ?? null;
		recordLedger = feedReach;
		const f = rangeFor(feedsFailedQuery, days, found, console.window_presets);
		const item = found.ledgers[feedsFailedQuery.ledger];
		const failureRanges = 'from' in f && item?.state === 'ok'
			? feedFailureRanges(f, item.first, feedReach === null ? null : rowSpan(feedReach)) : null;
		const paired = failureRanges?.paired ?? null;
		const later = failureRanges?.later ?? null;
		// The feed reads end on the newest published day, like every console window.
		const feedEnd = feedFound.through !== null && feedFound.through > data.publishedOn ? data.publishedOn : feedFound.through;
		const recordRange = rangeFor(feedHealthQuery, days, { ...feedFound, through: feedEnd }, console.window_presets);
		const t = rangeFor(fetchTimeQuery, days, found, console.window_presets);
		const voices = rangeFor(topVoicesQuery, days, found, console.window_presets);
		if (needTop) topSpan = 'from' in voices ? voices : null;
		if (needRecord) recordSpan = 'from' in recordRange ? recordRange : null;
		if (needCompared) comparedSpan = paired;
		if (needFeeds) span = paired;
		if (needLater) laterSpan = later;
		if (needFetch) fetchSpan = 'from' in t ? t : null;
		const publish = (slot: Slot, answer: Answer) => {
			if (active(slot)) slots[slot].publish(answer);
		};
		const batch: CoalescedAsk<Slot>[] = [];
		if (needTop) {
			if ('from' in voices) batch.push({ id: 'top', query: topVoicesQuery, range: voices });
			else publish('top', voices);
		}
		if (needRecord) {
			if ('from' in recordRange) batch.push({ id: 'record', query: feedHealthQuery, range: recordRange });
			else publish('record', recordRange);
		}
		if (needCompared) {
			if (paired !== null) batch.push({ id: 'compared', query: feedHealthQuery, range: paired });
			else publish('compared', { state: 'quiet' });
		}
		if (needFeeds) {
			if (paired !== null) batch.push({ id: 'feeds', query: feedsFailedQuery, range: paired });
			else publish('feeds', 'from' in f ? { state: 'quiet' } : f);
		}
		if (needLater) {
			if (later !== null) batch.push({ id: 'later', query: feedsFailedQuery, range: later });
			else publish('later', { state: 'quiet' });
		}
		if (needFetch) {
			if ('from' in t) batch.push({ id: 'fetch', query: fetchTimeQuery, range: t });
			else publish('fetch', t);
		}
		const reads = coalesceLedgerQueries(batch);
		const pending: Promise<void>[] = [];
		for (const [slot, read] of reads) {
			if (read.held !== null) publish(slot, read.held);
			else pending.push(read.promise.then((answer) => publish(slot, answer)));
		}
		await Promise.all(pending);
	}
	type Slot = 'top' | 'record' | 'compared' | 'feeds' | 'later' | 'fetch';
	const slots: Record<Slot, { query: PanelQuery; answer: () => Answer; range: () => Range | null; publish: (answer: Answer) => void }> = {
		top: { query: topVoicesQuery, answer: () => topAnswer, range: () => topSpan, publish: (answer) => { topAnswer = answer; } },
		record: { query: feedHealthQuery, answer: () => recordAnswer, range: () => recordSpan, publish: (answer) => { recordAnswer = answer; } },
		compared: { query: feedHealthQuery, answer: () => comparedAnswer, range: () => comparedSpan, publish: (answer) => { comparedAnswer = answer; } },
		feeds: { query: feedsFailedQuery, answer: () => feedsAnswer, range: () => span, publish: (answer) => { feedsAnswer = answer; } },
		later: { query: feedsFailedQuery, answer: () => laterAnswer, range: () => laterSpan, publish: (answer) => { laterAnswer = answer; } },
		fetch: { query: fetchTimeQuery, answer: () => fetchAnswer, range: () => fetchSpan, publish: (answer) => { fetchAnswer = answer; } }
	};
	const panelSlots: Readonly<Record<string, readonly Slot[]>> = {
		'top-voices': ['top'], 'feed-health': ['record'], 'feeds-failed': ['record', 'compared', 'feeds', 'later'], 'fetch-time': ['fetch']
	};
	providePanelControls((id) => {
		const used = panelSlots[id] ?? [];
		if (!ready || used.length === 0) return undefined;
		const currentAnswers = used.map((slot) => slots[slot].answer());
		const bounded = used.flatMap((slot) => {
			const { query, range, answer } = slots[slot];
			const span = range();
			return span === null ? [] : [{ id: slot, query, range: span, displayed: answer() }];
		});
		const refresh = bounded.length > 0 && !currentAnswers.includes('pending')
			? () => {
				const requestedEpoch = epoch;
				const requestedDays = windowDays;
				const generation = telemetryGeneration();
				return refreshPanelQueries(bounded, () => requestedEpoch === epoch && requestedDays === windowDays &&
					generation === telemetryGeneration() && used.every((slot, i) => slots[slot].answer() === currentAnswers[i]),
				(next) => { for (const [slot, answer] of next) slots[slot].publish(answer); });
			} : undefined;
		return { refresh, queries: panelReadQueries(currentAnswers, used.map((slot) => slots[slot].range())) };
	});
</script>

<svelte:head><title>Voices &mdash; Console &mdash; {data.ui.site_title}</title></svelte:head>
<ConsoleRouteFrame route="voices" days={windowDays} presets={console.window_presets} {busy} {ready} {sourceNotes}
	{tabs} activeTab="voices" tabsLabel="Voices sections"
	onTabSelect={(id) => void goto(voicesTabHref(id, base), { noScroll: true, keepFocus: true })}
	onWindowChange={choice.select} {answers} through={reach?.through ?? null} shimmerAfterMs={console.shimmer_after_ms} onRetry={() => void ask(true)}>
	<div role="tabpanel" aria-labelledby="route-tab-voices">
		<PanelGroup id={group.id} title={group.title} panels={group.panels.length}>
			<MixPanel id="top-voices" title="Top voices" view={mix.view} charts={[topVoices]}
				polarity={polarity['top-voices']} help={[
					'Published articles by the source that supplied them. Bars count the largest voices in this window, the largest at the bottom.',
					'The headline is their share of everything published; the key counts every other voice together.']}/>
			<MixPanel id="feed-health" title="Feed health" view={feedHealth.view} charts={[feedChart]}
				polarity={polarity['feed-health']} empty="No feed reads were recorded in this window." help={[
					'Feeds that failed in each run or UTC day: a failed read, or an answer with no entries. A feed counts once, by its worst read.',
					'A refused or rested feed was not asked, so it is not counted as failing.']}/>
			<FeedsFailedPanel days={windowDays} view={failed} {fallback} {articleState} {waiting}
				pairedLost={comparedState === 'missing' || comparedState === 'unreachable'}
				width={console.chart_width} height={console.chart_height} tileMinPx={console.tile_min_px} tickDensity={data.chart.tick_density} readoutMaxShare={data.chart.readout_max_share} minAttempts={console.min_attempts_for_rate} notes={failureNotes} feedNotes={input === null ? [] : feedReadNotes(input, feedWindow)}/>
			<FetchTimePanel days={windowDays} view={times} panelState={stateOf(fetchAnswer)} width={console.chart_width} height={console.chart_height} readoutMaxShare={data.chart.readout_max_share} notes={evidenceOf(fetchAnswer, fetchSpan)}/>
		</PanelGroup>
	</div>
</ConsoleRouteFrame>
