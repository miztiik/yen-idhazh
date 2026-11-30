<script lang="ts">
	/** What did sources supply, and what did the ranking do with their articles? */
	import { onMount, untrack } from 'svelte';
	import { useTelemetryGeneration, useWindowChoice } from '$lib/console/window-slot';
	import { buildRecordNotes, datedSourceNotes, panelSourceNotes } from '$lib/console/source-notes';
	import { rangeBounds } from '$lib/console/window-coverage';
	import { consoleKnobs, routeConsole, routeKnobs } from '$lib/console/route-console';
	import { rangeFor, routeReach, sliceOnce, retryAsks, type Range, type RouteReach } from '$lib/console/queries/window';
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
	import RouteStatus from '$lib/components/RouteStatus.svelte';
	import WindowControlSource from '$lib/components/WindowControlSource.svelte';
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
	let generation = 0;
	let session: symbol | null = null;
	const answers = $derived([feedsAnswer, laterAnswer, fetchAnswer, cutsAnswer, chosenAnswer]);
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
		...panelSourceNotes(whyChosenQuery.ledger, chosenAnswer, chosenSpan)
	]);

	onMount(() => {
		ready = true;
		return () => { generation++; };
	});
	$effect(() => {
		const days = windowDays;
		telemetryGeneration();
		if (ready) untrack(() => { void ask(false, days); });
	});
	function show(days: number) {
		choice.select(days);
	}
	async function ask(retry = false, days = windowDays) {
		const turn = ++generation;
		const current = readSession();
		const active = () => turn === generation && current === readSession();
		if (session !== current) retry = false;
		session = current;
		const needFeeds = !retry || stateOf(feedsAnswer) === 'unreachable';
		const needLater = !retry || stateOf(laterAnswer) === 'unreachable';
		const needFetch = !retry || stateOf(fetchAnswer) === 'unreachable';
		const needCuts = !retry || stateOf(cutsAnswer) === 'unreachable';
		const needChosen = !retry || stateOf(chosenAnswer) === 'unreachable';
		if (retry) retryAsks([
			...(needFeeds || needLater ? [feedsFailedQuery] : []), ...(needFetch ? [fetchTimeQuery] : []),
			...(needCuts ? [sourceCutsQuery] : []), ...(needChosen ? [whyChosenQuery] : [])
		]);
		if (needFeeds) feedsAnswer = 'pending';
		if (needLater) laterAnswer = 'pending';
		if (needFetch) fetchAnswer = 'pending';
		if (needCuts) cutsAnswer = 'pending';
		if (needChosen) chosenAnswer = 'pending';
		const found = await routeReach([feedsFailedQuery.ledger], feedsFailedQuery.live);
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
		await Promise.all([
			needFeeds ? (paired ? sliceOnce(feedsFailedQuery, paired) : Promise.resolve<Answer>('from' in f ? { state: 'quiet' } : f))
				.then((answer) => { if (active()) feedsAnswer = answer; }) : null,
			needLater ? (later ? sliceOnce(feedsFailedQuery, later) : Promise.resolve<Answer>({ state: 'quiet' }))
				.then((answer) => { if (active()) laterAnswer = answer; }) : null,
			needFetch ? ('from' in t ? sliceOnce(fetchTimeQuery, t) : Promise.resolve(t)).then((answer) => { if (active()) fetchAnswer = answer; }) : null,
			needCuts ? ('from' in c ? sliceOnce(sourceCutsQuery, c) : Promise.resolve(c)).then((answer) => { if (active()) cutsAnswer = answer; }) : null,
			needChosen ? ('from' in y ? sliceOnce(whyChosenQuery, y) : Promise.resolve(y)).then((answer) => { if (active()) chosenAnswer = answer; }) : null
		]);
	}
</script>

<svelte:head><title>Voices &mdash; Console &mdash; {data.ui.site_title}</title></svelte:head>
<RouteStatus route="voices" {answers} days={windowDays} through={reach?.through ?? null} shimmerAfterMs={console.shimmer_after_ms} onRetry={() => void ask(true)}>
	<WindowControlSource route="voices" days={windowDays} presets={console.window_presets} {busy} {ready} {sourceNotes} onChange={show}/>
	<PanelGroup id={config.panel_groups[0].id} title={config.panel_groups[0].title} panels={config.panel_groups[0].panels.length}>
		<SourceHealthPanel {census} width={console.chart_width} height={console.chart_height}/>
		<FeedsFailedPanel days={windowDays} view={failed} {fallback} {articleState} {waiting}
			width={console.chart_width} height={console.chart_height} tileMinPx={console.tile_min_px} readoutMaxShare={data.chart.readout_max_share} minAttempts={console.min_attempts_for_rate} notes={failureNotes} feedNotes={feedReadNotes(data.feedInput, feedWindow)}/>
		<FetchTimePanel days={windowDays} view={times} panelState={stateOf(fetchAnswer)} width={console.chart_width} height={console.chart_height} readoutMaxShare={data.chart.readout_max_share} notes={evidenceOf(fetchAnswer, fetchSpan)}/>
		<RetiringPanel strip={data.retiring} drawing={retirement} cap={console.source_rows} readoutMaxShare={data.chart.readout_max_share} width={console.chart_width} height={console.chart_height}/>
		<SourceCutsPanel days={windowDays} view={cuts} panelState={stateOf(cutsAnswer)} width={console.chart_width} height={console.chart_height} readoutMaxShare={data.chart.readout_max_share} notes={evidenceOf(cutsAnswer, cutsSpan)}/>
	</PanelGroup>
	<PanelGroup id={config.panel_groups[1].id} title={config.panel_groups[1].title} panels={config.panel_groups[1].panels.length}>
		<RankingDiscountPanel {discount} width={console.chart_width} height={console.chart_height}/>
		<WhyChosenPanel view={chosen} panelState={stateOf(chosenAnswer)} width={console.chart_width} height={console.chart_height} readoutMaxShare={data.chart.readout_max_share} notes={evidenceOf(chosenAnswer, chosenSpan)}/>
	</PanelGroup>
</RouteStatus>
