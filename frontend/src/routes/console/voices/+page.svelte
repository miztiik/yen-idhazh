<script lang="ts">
	/** Which sources failed to supply their articles, and how long did fetching take? */
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { useTelemetryGeneration, useWindowChoice } from '$lib/console/window-slot';
	import { buildRecordNotes, panelSourceNotes } from '$lib/console/source-notes';
	import { rangeBounds } from '$lib/console/window-coverage';
	import { consoleKnobs, routeConsole, routeKnobs } from '$lib/console/route-console';
	import { rangeFor, routeReach, retryAsks, type PanelQuery, type Range, type RouteReach } from '$lib/console/queries/window';
	import { coalesceLedgerQueries, type CoalescedAsk } from '$lib/console/coalesce-ledger-queries';
	import { panelReadQueries, providePanelControls } from '$lib/console/panel-controls';
	import { refreshPanelQueries } from '$lib/console/refresh-panel-queries';
	import { feedsFailedQuery, fetchTimeQuery } from '$lib/console/queries/voices';
	import { readSession } from '$lib/data/read-session';
	import { evidenceOf, rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import { articleFetchesWaiting, feedFailureRanges, feedsFailed, feedReadNotes, observedFeedDates } from '$lib/console/voices/feeds-failed';
	import { feedFailurePreview } from '$lib/console/voices/feed-failure-preview';
	import { fetchTime } from '$lib/console/voices/fetch-time';
	import { voicesTabHref, voicesTabs } from '$lib/console/voices/tabs';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import FeedsFailedPanel from '$lib/console/voices/FeedsFailedPanel.svelte';
	import FetchTimePanel from '$lib/console/voices/FetchTimePanel.svelte';

	let { data } = $props();
	const console = consoleKnobs();
	const [group] = routeConsole('voices').panel_groups;
	const knobs = routeKnobs('voices', ['article_fails_marked', 'article_fails_named', 'feed_preview_rows']);
	const tabs = voicesTabs(base);
	const choice = useWindowChoice();
	const telemetryGeneration = useTelemetryGeneration();
	const windowDays = $derived(choice.days);
	let ready = $state(false);
	let reach = $state<RouteReach | null>(null);
	let feedsAnswer = $state<Answer>('pending');
	let laterAnswer = $state<Answer>({ state: 'quiet' });
	let fetchAnswer = $state<Answer>('pending');
	let span = $state<Range | null>(null);
	let laterSpan = $state<Range | null>(null);
	let fetchSpan = $state<Range | null>(null);
	let epoch = 0;
	let ticketSeq = 0;
	const askTicket = new Map<string, number>();
	let session: symbol | null = null;
	const answers = $derived([feedsAnswer, laterAnswer, fetchAnswer]);
	const busy = $derived(answers.includes('pending'));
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
		const needFeeds = !retry || stateOf(feedsAnswer) === 'unreachable';
		const needLater = !retry || stateOf(laterAnswer) === 'unreachable';
		const needFetch = !retry || stateOf(fetchAnswer) === 'unreachable';
		if (retry) retryAsks([
			...(needFeeds || needLater ? [feedsFailedQuery] : []), ...(needFetch ? [fetchTimeQuery] : [])
		]);
		const tickets = new Map<Slot, number>();
		const claim = (slot: Slot) => {
			const ticket = ++ticketSeq;
			tickets.set(slot, ticket);
			askTicket.set(slot, ticket);
		};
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
		if (needFeeds) span = paired;
		if (needLater) laterSpan = later;
		if (needFetch) fetchSpan = 'from' in t ? t : null;
		const publish = (slot: Slot, answer: Answer) => {
			if (active(slot)) slots[slot].publish(answer);
		};
		const batch: CoalescedAsk<Slot>[] = [];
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
	type Slot = 'feeds' | 'later' | 'fetch';
	const slots: Record<Slot, { query: PanelQuery; answer: () => Answer; range: () => Range | null; publish: (answer: Answer) => void }> = {
		feeds: { query: feedsFailedQuery, answer: () => feedsAnswer, range: () => span, publish: (answer) => { feedsAnswer = answer; } },
		later: { query: feedsFailedQuery, answer: () => laterAnswer, range: () => laterSpan, publish: (answer) => { laterAnswer = answer; } },
		fetch: { query: fetchTimeQuery, answer: () => fetchAnswer, range: () => fetchSpan, publish: (answer) => { fetchAnswer = answer; } }
	};
	providePanelControls((id) => {
		const used: readonly Slot[] = id === 'feeds-failed' ? ['feeds', 'later'] : id === 'fetch-time' ? ['fetch'] : [];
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
			<FeedsFailedPanel days={windowDays} view={failed} {fallback} {articleState} {waiting}
				width={console.chart_width} height={console.chart_height} tileMinPx={console.tile_min_px} readoutMaxShare={data.chart.readout_max_share} minAttempts={console.min_attempts_for_rate} notes={failureNotes} feedNotes={feedReadNotes(data.feedInput, feedWindow)}/>
			<FetchTimePanel days={windowDays} view={times} panelState={stateOf(fetchAnswer)} width={console.chart_width} height={console.chart_height} readoutMaxShare={data.chart.readout_max_share} notes={evidenceOf(fetchAnswer, fetchSpan)}/>
		</PanelGroup>
	</div>
</ConsoleRouteFrame>
