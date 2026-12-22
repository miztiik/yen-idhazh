<script lang="ts">
	/** What did sources supply, and what did the ranking do with their articles? */
	import { onMount, untrack } from 'svelte';
	import { useTelemetryGeneration, useWindowChoice } from '$lib/console/window-slot';
	import { buildRecordNotes, datedSourceNotes, panelSourceNotes } from '$lib/console/source-notes';
	import { rangeBounds } from '$lib/console/window-coverage';
	import { consoleKnobs, routeConsole, routeKnobs } from '$lib/console/route-console';
	import { rangeFor, routeReach, retryAsks, type PanelQuery, type Range, type RouteReach } from '$lib/console/queries/window';
	import { coalesceLedgerQueries, type CoalescedAsk } from '$lib/console/coalesce-ledger-queries';
	import { panelReadQueries, providePanelControls } from '$lib/console/panel-controls';
	import { refreshPanelQueries } from '$lib/console/refresh-panel-queries';
	import { feedsFailedQuery, fetchTimeQuery, sourceCutsQuery, whyChosenQuery } from '$lib/console/queries/voices';
	import { readSession } from '$lib/data/read-session';
	import { evidenceOf, rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import { sourceHealth } from '$lib/console/voices/source-health';
	import { rankingDiscount } from '$lib/console/voices/ranking-discount';
	import { retirementDrawing } from '$lib/console/voices/retiring';
	import { articleFetchesWaiting, feedFailureRanges, feedsFailed, feedReadNotes, observedFeedDates } from '$lib/console/voices/feeds-failed';
	import { feedFailurePreview } from '$lib/console/voices/feed-failure-preview';
	import { fetchTime } from '$lib/console/voices/fetch-time';
	import { sourceCuts } from '$lib/console/voices/source-cuts';
	import { whyChosen } from '$lib/console/voices/why-chosen';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import SourceHealthPanel from '$lib/console/voices/SourceHealthPanel.svelte';
	import FeedsFailedPanel from '$lib/console/voices/FeedsFailedPanel.svelte';
	import FetchTimePanel from '$lib/console/voices/FetchTimePanel.svelte';
	import RetiringPanel from '$lib/console/voices/RetiringPanel.svelte';
	import SourceCutsPanel from '$lib/console/voices/SourceCutsPanel.svelte';
	import RankingDiscountPanel from '$lib/console/voices/RankingDiscountPanel.svelte';
	import WhyChosenPanel from '$lib/console/voices/WhyChosenPanel.svelte';

	let { data } = $props();
	const console = consoleKnobs();
	const config = routeConsole('voices');
	const knobs = routeKnobs('voices', ['article_fails_marked', 'article_fails_named', 'feed_preview_rows', 'why_chosen_rows']);
	const choice = useWindowChoice();
	const telemetryGeneration = useTelemetryGeneration();
	const windowDays = $derived(choice.days);
	let ready = $state(false);
	let visibleGroups = $state.raw<ReadonlySet<string>>(new Set([config.panel_groups[0].id]));
	let reach = $state<RouteReach | null>(null);
	let feedsAnswer = $state<Answer>('pending');
	let laterAnswer = $state<Answer>({ state: 'quiet' });
	let fetchAnswer = $state<Answer>('pending');
	let cutsAnswer = $state<Answer>('pending');
	let chosenAnswer = $state<Answer>('pending');
	let span = $state<Range | null>(null);
	let laterSpan = $state<Range | null>(null);
	let fetchSpan = $state<Range | null>(null);
	let cutsSpan = $state<Range | null>(null);
	let chosenSpan = $state<Range | null>(null);
	let epoch = 0;
	let ticketSeq = 0;
	let chosenStarted = false;
	const askTicket = new Map<string, number>();
	let session: symbol | null = null;
	const group1Id = config.panel_groups[1].id;
	const group1Visible = $derived(visibleGroups.has(group1Id));
	const answers = $derived(group1Visible
		? [feedsAnswer, laterAnswer, fetchAnswer, cutsAnswer, chosenAnswer]
		: [feedsAnswer, laterAnswer, fetchAnswer, cutsAnswer]);
	const busy = $derived(answers.includes('pending'));
	const census = $derived(sourceHealth(data.sourceView, console.source_rows));
	const discount = $derived(rankingDiscount(data.sourceView, console.source_rows));
	const retirement = $derived(retirementDrawing(data.retiring, data.chart.tick_density));
	const fallback = $derived(feedFailurePreview(data.feedInput, data.publishedOn, windowDays, knobs.feed_preview_rows));
	const feedWindow = $derived(fallback.state === 'read' ? fallback : null);
	const feedDates = $derived(observedFeedDates(data.feedInput));
	const waiting = $derived(articleFetchesWaiting(feedDates, rowsOf(laterAnswer)));
	const failed = $derived(feedsAnswer === 'pending' || feedsAnswer.state !== 'ok' || span === null || feedWindow === null
		? null : feedsFailed(data.feedInput, rowsOf(feedsAnswer), span, feedWindow, console.feed_rows,
			knobs.article_fails_marked, knobs.article_fails_named));
	const times = $derived(fetchTime(rowsOf(fetchAnswer), console.source_rows, data.number_format));
	const cuts = $derived(cutsSpan === null ? null : sourceCuts(rowsOf(cutsAnswer), cutsSpan, console.source_rows));
	const chosen = $derived(whyChosen(rowsOf(chosenAnswer), knobs.why_chosen_rows));
	const articleState = $derived(span === null && laterSpan !== null && feedsAnswer !== 'pending'
		? laterAnswer !== 'pending' && laterAnswer.state === 'ok' ? 'quiet' : stateOf(laterAnswer)
		: stateOf(feedsAnswer));
	const failureNotes = $derived([...new Set([...evidenceOf(feedsAnswer, span), ...evidenceOf(laterAnswer, laterSpan)])]);
	const sourceReportDay = $derived(typeof data.sourceView?.generated_at === 'string' ? data.sourceView.generated_at.slice(0, 10) : '');
	const sourceNotes = $derived([
		...buildRecordNotes('Feed reads', data.feedInput.read, feedWindow),
		...(failed !== null && feedWindow !== null && span !== null && span.from < feedWindow.start
			? buildRecordNotes('Feed reads for comparison', data.feedInput.read, rangeBounds(span)) : []),
		...datedSourceNotes('build', 'Source decisions (report day)', sourceReportDay ? [sourceReportDay] : []),
		...datedSourceNotes('build', 'Source publishing record', data.retiring?.dates ?? []),
		...panelSourceNotes(feedsFailedQuery.ledger, feedsAnswer, span),
		...panelSourceNotes(feedsFailedQuery.ledger, laterAnswer, laterSpan),
		...panelSourceNotes(fetchTimeQuery.ledger, fetchAnswer, fetchSpan),
		...panelSourceNotes(sourceCutsQuery.ledger, cutsAnswer, cutsSpan),
		...(group1Visible ? panelSourceNotes(whyChosenQuery.ledger, chosenAnswer, chosenSpan) : [])
	]);

	function revealGroup(id: string) {
		if (visibleGroups.has(id)) return;
		visibleGroups = new Set([...visibleGroups, id]);
	}

	onMount(() => {
		ready = true;
		return () => { epoch++; };
	});
	$effect(() => {
		const days = windowDays;
		telemetryGeneration();
		if (ready) untrack(() => { void ask(false, days); });
	});
	$effect(() => {
		const revealed = group1Visible;
		if (!ready || !revealed || chosenStarted) return;
		untrack(() => { void askChosen(windowDays); });
	});
	function show(days: number) {
		choice.select(days);
	}
	async function askChosen(days = windowDays) {
		const runEpoch = epoch;
		const current = readSession();
		const ticket = ++ticketSeq;
		chosenStarted = true;
		askTicket.set('chosen', ticket);
		const active = () => runEpoch === epoch && current === readSession() && askTicket.get('chosen') === ticket;
		chosenAnswer = 'pending';
		const found = reach ?? await routeReach([whyChosenQuery.ledger]);
		if (!active()) return;
		reach = found;
		const y = rangeFor(whyChosenQuery, days, found, console.window_presets);
		chosenSpan = 'from' in y ? y : null;
		if (!('from' in y)) {
			chosenAnswer = y;
			return;
		}
		const read = coalesceLedgerQueries([{ id: 'chosen', query: whyChosenQuery, range: y }]).get('chosen')!;
		if (read.held !== null) {
			chosenAnswer = read.held;
		} else {
			const answer = await read.promise;
			if (active()) chosenAnswer = answer;
		}
	}
	async function ask(retry = false, days = windowDays) {
		const current = readSession();
		if (session !== current) retry = false;
		session = current;
		if (!retry) {
			epoch += 1;
			chosenStarted = false;
			reach = null;
		}
		const runEpoch = epoch;
		const needFeeds = !retry || stateOf(feedsAnswer) === 'unreachable';
		const needLater = !retry || stateOf(laterAnswer) === 'unreachable';
		const needFetch = !retry || stateOf(fetchAnswer) === 'unreachable';
		const needCuts = !retry || stateOf(cutsAnswer) === 'unreachable';
		const needChosen = group1Visible && (!retry || stateOf(chosenAnswer) === 'unreachable');
		if (retry) retryAsks([
			...(needFeeds || needLater ? [feedsFailedQuery] : []), ...(needFetch ? [fetchTimeQuery] : []),
			...(needCuts ? [sourceCutsQuery] : []), ...(needChosen ? [whyChosenQuery] : [])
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
		if (needCuts) { claim('cuts'); cutsAnswer = 'pending'; }
		if (needChosen) { claim('chosen'); chosenStarted = true; chosenAnswer = 'pending'; }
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
		const c = rangeFor(sourceCutsQuery, days, found, console.window_presets);
		const y = rangeFor(whyChosenQuery, days, found, console.window_presets);
		if (needFeeds) span = paired;
		if (needLater) laterSpan = later;
		if (needFetch) fetchSpan = 'from' in t ? t : null;
		if (needCuts) cutsSpan = 'from' in c ? c : null;
		if (needChosen) chosenSpan = 'from' in y ? y : null;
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
		if (needCuts) {
			if ('from' in c) batch.push({ id: 'cuts', query: sourceCutsQuery, range: c });
			else publish('cuts', c);
		}
		if (needChosen) {
			if ('from' in y) batch.push({ id: 'chosen', query: whyChosenQuery, range: y });
			else publish('chosen', y);
		}
		const reads = coalesceLedgerQueries(batch);
		const pending: Promise<void>[] = [];
		for (const [slot, read] of reads) {
			if (read.held !== null) publish(slot, read.held);
			else pending.push(read.promise.then((answer) => publish(slot, answer)));
		}
		await Promise.all(pending);
	}
	type Slot = 'feeds' | 'later' | 'fetch' | 'cuts' | 'chosen';
	const slots: Record<Slot, { query: PanelQuery; answer: () => Answer; range: () => Range | null; publish: (answer: Answer) => void }> = {
		feeds: { query: feedsFailedQuery, answer: () => feedsAnswer, range: () => span, publish: (answer) => { feedsAnswer = answer; } },
		later: { query: feedsFailedQuery, answer: () => laterAnswer, range: () => laterSpan, publish: (answer) => { laterAnswer = answer; } },
		fetch: { query: fetchTimeQuery, answer: () => fetchAnswer, range: () => fetchSpan, publish: (answer) => { fetchAnswer = answer; } },
		cuts: { query: sourceCutsQuery, answer: () => cutsAnswer, range: () => cutsSpan, publish: (answer) => { cutsAnswer = answer; } },
		chosen: { query: whyChosenQuery, answer: () => chosenAnswer, range: () => chosenSpan, publish: (answer) => { chosenAnswer = answer; } }
	};
	providePanelControls((id) => {
		const used: readonly Slot[] = id === 'feeds-failed' ? ['feeds', 'later']
			: id === 'fetch-time' ? ['fetch'] : id === 'source-cuts' ? ['cuts']
				: id === 'why-chosen' ? ['chosen'] : [];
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
	onWindowChange={show} {answers} through={reach?.through ?? null} shimmerAfterMs={console.shimmer_after_ms} onRetry={() => void ask(true)}>
	<PanelGroup id={config.panel_groups[0].id} title={config.panel_groups[0].title} panels={config.panel_groups[0].panels.length}>
		<SourceHealthPanel {census} width={console.chart_width} height={console.chart_height}/>
		<FeedsFailedPanel days={windowDays} view={failed} {fallback} {articleState} {waiting}
			width={console.chart_width} height={console.chart_height} tileMinPx={console.tile_min_px} readoutMaxShare={data.chart.readout_max_share} minAttempts={console.min_attempts_for_rate} notes={failureNotes} feedNotes={feedReadNotes(data.feedInput, feedWindow)}/>
		<FetchTimePanel days={windowDays} view={times} panelState={stateOf(fetchAnswer)} width={console.chart_width} height={console.chart_height} readoutMaxShare={data.chart.readout_max_share} notes={evidenceOf(fetchAnswer, fetchSpan)}/>
		<RetiringPanel strip={data.retiring} drawing={retirement} cap={console.source_rows} readoutMaxShare={data.chart.readout_max_share} width={console.chart_width} height={console.chart_height}/>
		<SourceCutsPanel days={windowDays} view={cuts} panelState={stateOf(cutsAnswer)} width={console.chart_width} height={console.chart_height} readoutMaxShare={data.chart.readout_max_share} notes={evidenceOf(cutsAnswer, cutsSpan)}/>
	</PanelGroup>
	<PanelGroup id={config.panel_groups[1].id} title={config.panel_groups[1].title} panels={config.panel_groups[1].panels.length} defer onVisible={() => revealGroup(group1Id)}>
		<RankingDiscountPanel {discount} width={console.chart_width} height={console.chart_height}/>
		<WhyChosenPanel view={chosen} panelState={group1Visible ? stateOf(chosenAnswer) : 'loading'} width={console.chart_width} height={console.chart_height} readoutMaxShare={data.chart.readout_max_share} notes={group1Visible ? evidenceOf(chosenAnswer, chosenSpan) : []}/>
	</PanelGroup>
</ConsoleRouteFrame>
