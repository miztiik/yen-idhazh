<script lang="ts">
	/** Which sources failed to supply their articles, and how long did fetching take? */
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { useTelemetryGeneration, useWindowChoice } from '$lib/console/window-slot';
	import { buildRecordNotes, panelSourceNotes } from '$lib/console/source-notes';
	import { rangeBounds } from '$lib/console/window-coverage';
	import { consoleKnobs, routeConsole, routeKnobs, routePolarity } from '$lib/console/route-console';
	import { rangeFor, routeReach, retryAsks, type PanelQuery, type Range, type RouteReach } from '$lib/console/queries/window';
	import { coalesceLedgerQueries, type CoalescedAsk } from '$lib/console/coalesce-ledger-queries';
	import { panelReadQueries, providePanelControls } from '$lib/console/panel-controls';
	import { refreshPanelQueries } from '$lib/console/refresh-panel-queries';
	import { feedsFailedQuery, fetchTimeQuery, topVoicesQuery } from '$lib/console/queries/voices';
	import { readSession } from '$lib/data/read-session';
	import { evidenceOf, rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import { articleFetchesWaiting, feedFailureRanges, feedsFailed, feedReadNotes, observedFeedDates } from '$lib/console/voices/feeds-failed';
	import { feedFailurePreview } from '$lib/console/voices/feed-failure-preview';
	import { fetchTime } from '$lib/console/voices/fetch-time';
	import { useArticleMix } from '$lib/console/voices/article-mix.svelte';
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
	const polarity = routePolarity('voices', ['top-voices']);
	const floor = console.min_attempts_for_rate;
	const tabs = voicesTabs(base);
	const choice = useWindowChoice();
	const telemetryGeneration = useTelemetryGeneration();
	const windowDays = $derived(choice.days);
	let ready = $state(false);
	let reach = $state<RouteReach | null>(null);
	let topAnswer = $state.raw<Answer>('pending');
	let feedsAnswer = $state.raw<Answer>('pending');
	let laterAnswer = $state.raw<Answer>({ state: 'quiet' });
	let fetchAnswer = $state.raw<Answer>('pending');
	let topSpan = $state<Range | null>(null);
	let span = $state<Range | null>(null);
	let laterSpan = $state<Range | null>(null);
	let fetchSpan = $state<Range | null>(null);
	let epoch = 0;
	let ticketSeq = 0;
	const askTicket = new Map<string, number>();
	let session: symbol | null = null;
	const answers = $derived([topAnswer, feedsAnswer, laterAnswer, fetchAnswer]);
	const busy = $derived(answers.includes('pending'));
	const mix = useArticleMix(() => ({ answer: topAnswer, range: topSpan }), floor, () => data.chart);
	const topVoices = $derived(topVoicesChart(mix.view.slots, knobs.top_voices, floor));
	const fallback = $derived(feedFailurePreview(data.feedInput, data.publishedOn, windowDays, knobs.feed_preview_rows));
	const feedWindow = $derived(fallback.state === 'read' ? fallback : null);
	const feedDates = $derived(observedFeedDates(data.feedInput));
	const waiting = $derived(articleFetchesWaiting(feedDates, rowsOf(laterAnswer)));
	const failed = $derived(feedsAnswer === 'pending' || feedsAnswer.state !== 'ok' || span === null || feedWindow === null
		? null : feedsFailed(data.feedInput, rowsOf(feedsAnswer), span, feedWindow, console.feed_rows,
			knobs.article_fails_marked, knobs.article_fails_named));
	const times = $derived(fetchTime(rowsOf(fetchAnswer), console.source_rows, data.number_format));
	const articleState = $derived(span === null && laterSpan !== null && feedsAnswer !== 'pending'
		? laterAnswer !== 'pending' && laterAnswer.state === 'ok' ? 'quiet' : stateOf(laterAnswer)
		: stateOf(feedsAnswer));
	const failureNotes = $derived([...new Set([...evidenceOf(feedsAnswer, span), ...evidenceOf(laterAnswer, laterSpan)])]);
	const sourceNotes = $derived([
		...panelSourceNotes(topVoicesQuery.ledger, topAnswer, topSpan),
		...buildRecordNotes('Feed reads', data.feedInput.read, feedWindow),
		...(failed !== null && feedWindow !== null && span !== null && span.from < feedWindow.start
			? buildRecordNotes('Feed reads for comparison', data.feedInput.read, rangeBounds(span)) : []),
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
		}
		const runEpoch = epoch;
		const needTop = !retry || stateOf(topAnswer) === 'unreachable';
		const needFeeds = !retry || stateOf(feedsAnswer) === 'unreachable';
		const needLater = !retry || stateOf(laterAnswer) === 'unreachable';
		const needFetch = !retry || stateOf(fetchAnswer) === 'unreachable';
		if (retry) retryAsks([
			...(needTop ? [topVoicesQuery] : []),
			...(needFeeds || needLater ? [feedsFailedQuery] : []), ...(needFetch ? [fetchTimeQuery] : [])
		]);
		const tickets = new Map<Slot, number>();
		const claim = (slot: Slot) => {
			const ticket = ++ticketSeq;
			tickets.set(slot, ticket);
			askTicket.set(slot, ticket);
		};
		if (needTop) { claim('top'); topAnswer = 'pending'; }
		if (needFeeds) { claim('feeds'); feedsAnswer = 'pending'; }
		if (needLater) { claim('later'); laterAnswer = 'pending'; }
		if (needFetch) { claim('fetch'); fetchAnswer = 'pending'; }
		const active = (slot?: Slot) => runEpoch === epoch && current === readSession() &&
			(slot === undefined || askTicket.get(slot) === tickets.get(slot));
		const found = await routeReach([feedsFailedQuery.ledger]);
		if (!active()) return;
		reach = found;
		const f = rangeFor(feedsFailedQuery, days, found, console.window_presets);
		const item = found.ledgers[feedsFailedQuery.ledger];
		const failureRanges = 'from' in f && item?.state === 'ok' ? feedFailureRanges(f, item.first, feedDates) : null;
		const paired = failureRanges?.paired ?? null;
		const later = failureRanges?.later ?? null;
		const t = rangeFor(fetchTimeQuery, days, found, console.window_presets);
		const voices = rangeFor(topVoicesQuery, days, found, console.window_presets);
		if (needTop) topSpan = 'from' in voices ? voices : null;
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
	type Slot = 'top' | 'feeds' | 'later' | 'fetch';
	const slots: Record<Slot, { query: PanelQuery; answer: () => Answer; range: () => Range | null; publish: (answer: Answer) => void }> = {
		top: { query: topVoicesQuery, answer: () => topAnswer, range: () => topSpan, publish: (answer) => { topAnswer = answer; } },
		feeds: { query: feedsFailedQuery, answer: () => feedsAnswer, range: () => span, publish: (answer) => { feedsAnswer = answer; } },
		later: { query: feedsFailedQuery, answer: () => laterAnswer, range: () => laterSpan, publish: (answer) => { laterAnswer = answer; } },
		fetch: { query: fetchTimeQuery, answer: () => fetchAnswer, range: () => fetchSpan, publish: (answer) => { fetchAnswer = answer; } }
	};
	const panelSlots: Readonly<Record<string, readonly Slot[]>> = {
		'top-voices': ['top'], 'feeds-failed': ['feeds', 'later'], 'fetch-time': ['fetch']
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
			<FeedsFailedPanel days={windowDays} view={failed} {fallback} {articleState} {waiting}
				width={console.chart_width} height={console.chart_height} tileMinPx={console.tile_min_px} readoutMaxShare={data.chart.readout_max_share} minAttempts={console.min_attempts_for_rate} notes={failureNotes} feedNotes={feedReadNotes(data.feedInput, feedWindow)}/>
			<FetchTimePanel days={windowDays} view={times} panelState={stateOf(fetchAnswer)} width={console.chart_width} height={console.chart_height} readoutMaxShare={data.chart.readout_max_share} notes={evidenceOf(fetchAnswer, fetchSpan)}/>
		</PanelGroup>
	</div>
</ConsoleRouteFrame>
