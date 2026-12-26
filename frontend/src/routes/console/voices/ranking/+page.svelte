<script lang="ts">
	/** Where does each source stand, and what did the ranking do with its articles? */
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { useTelemetryGeneration, useWindowChoice } from '$lib/console/window-slot';
	import { datedSourceNotes, panelSourceNotes } from '$lib/console/source-notes';
	import { consoleKnobs, routeConsole, routeKnobs } from '$lib/console/route-console';
	import { rangeFor, routeReach, retryAsks, type Range, type RouteReach } from '$lib/console/queries/window';
	import { coalesceLedgerQueries } from '$lib/console/coalesce-ledger-queries';
	import { panelReadQueries, providePanelControls } from '$lib/console/panel-controls';
	import { refreshPanelQueries } from '$lib/console/refresh-panel-queries';
	import { whyChosenQuery } from '$lib/console/queries/voices';
	import { readSession } from '$lib/data/read-session';
	import { evidenceOf, rowsOf, stateOf, type Answer } from '$lib/console/voices/record';
	import { sourceHealth } from '$lib/console/voices/source-health';
	import { rankingDiscount } from '$lib/console/voices/ranking-discount';
	import { retirementDrawing } from '$lib/console/voices/retiring';
	import { whyChosen } from '$lib/console/voices/why-chosen';
	import { voicesTabHref, voicesTabs } from '$lib/console/voices/tabs';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import SourceHealthPanel from '$lib/console/voices/SourceHealthPanel.svelte';
	import RetiringPanel from '$lib/console/voices/RetiringPanel.svelte';
	import RankingDiscountPanel from '$lib/console/voices/RankingDiscountPanel.svelte';
	import WhyChosenPanel from '$lib/console/voices/WhyChosenPanel.svelte';

	let { data } = $props();
	const console = consoleKnobs();
	const [, standing, ranking] = routeConsole('voices').panel_groups;
	const knobs = routeKnobs('voices', ['why_chosen_rows']);
	const tabs = voicesTabs(base);
	const choice = useWindowChoice();
	const telemetryGeneration = useTelemetryGeneration();
	const windowDays = $derived(choice.days);
	let ready = $state(false);
	let revealed = $state(false);
	let reach = $state<RouteReach | null>(null);
	let chosenAnswer = $state<Answer>('pending');
	let chosenSpan = $state<Range | null>(null);
	let ticket = 0;
	const census = $derived(sourceHealth(data.sourceView, console.source_rows));
	const discount = $derived(rankingDiscount(data.sourceView, console.source_rows));
	const retirement = $derived(retirementDrawing(data.retiring, data.chart.tick_density));
	const chosen = $derived(whyChosen(rowsOf(chosenAnswer), knobs.why_chosen_rows));
	const sourceReportDay = $derived(typeof data.sourceView?.generated_at === 'string' ? data.sourceView.generated_at.slice(0, 10) : '');
	const sourceNotes = $derived([
		...datedSourceNotes('build', 'Source decisions (report day)', sourceReportDay ? [sourceReportDay] : []),
		...datedSourceNotes('build', 'Source publishing record', data.retiring?.dates ?? []),
		...(revealed ? panelSourceNotes(whyChosenQuery.ledger, chosenAnswer, chosenSpan) : [])
	]);

	onMount(() => {
		ready = true;
		return () => { ticket++; };
	});
	$effect(() => {
		const days = windowDays;
		telemetryGeneration();
		if (ready && revealed) untrack(() => { void ask(days); });
	});
	async function ask(days: number) {
		const current = readSession();
		const mine = ++ticket;
		const active = () => mine === ticket && current === readSession();
		chosenAnswer = 'pending';
		const found = await routeReach([whyChosenQuery.ledger]);
		if (!active()) return;
		reach = found;
		const range = rangeFor(whyChosenQuery, days, found, console.window_presets);
		chosenSpan = 'from' in range ? range : null;
		if (!('from' in range)) {
			chosenAnswer = range;
			return;
		}
		const read = coalesceLedgerQueries([{ id: 'chosen', query: whyChosenQuery, range }]).get('chosen')!;
		const answer = read.held ?? await read.promise;
		if (active()) chosenAnswer = answer;
	}
	function retry() {
		retryAsks([whyChosenQuery]);
		void ask(windowDays);
	}
	providePanelControls((id) => {
		if (!ready || id !== 'why-chosen') return undefined;
		const displayed = chosenAnswer;
		const range = chosenSpan;
		const refresh = range !== null && displayed !== 'pending'
			? () => {
				const requested = ticket;
				const requestedDays = windowDays;
				const generation = telemetryGeneration();
				return refreshPanelQueries([{ id: 'chosen', query: whyChosenQuery, range, displayed }],
					() => requested === ticket && requestedDays === windowDays &&
						generation === telemetryGeneration() && chosenAnswer === displayed,
					(next) => { chosenAnswer = next.get('chosen')!; });
			} : undefined;
		return { refresh, queries: panelReadQueries([displayed], [range]) };
	});
</script>

<svelte:head><title>Voices &mdash; Ranking &mdash; Console &mdash; {data.ui.site_title}</title></svelte:head>
<!-- An empty answer list reads as quiet, so the unrevealed group answers ok. -->
<ConsoleRouteFrame route="voices" days={windowDays} presets={console.window_presets}
	busy={revealed && chosenAnswer === 'pending'} {ready} {sourceNotes}
	{tabs} activeTab="ranking" tabsLabel="Voices sections"
	onTabSelect={(id) => void goto(voicesTabHref(id, base), { noScroll: true, keepFocus: true })}
	onWindowChange={choice.select} answers={revealed ? [chosenAnswer] : [{ state: 'ok' }]}
	through={reach?.through ?? null} shimmerAfterMs={console.shimmer_after_ms} onRetry={retry}>
	<div role="tabpanel" aria-labelledby="route-tab-ranking">
		<PanelGroup id={standing.id} title={standing.title} panels={standing.panels.length}>
			<SourceHealthPanel {census} width={console.chart_width} height={console.chart_height}/>
			<RetiringPanel strip={data.retiring} drawing={retirement} cap={console.source_rows} readoutMaxShare={data.chart.readout_max_share} width={console.chart_width} height={console.chart_height}/>
		</PanelGroup>
		<PanelGroup id={ranking.id} title={ranking.title} panels={ranking.panels.length} defer onVisible={() => { revealed = true; }}>
			<RankingDiscountPanel {discount} width={console.chart_width} height={console.chart_height}/>
			<WhyChosenPanel view={chosen} panelState={stateOf(chosenAnswer)} width={console.chart_width} height={console.chart_height} readoutMaxShare={data.chart.readout_max_share} notes={evidenceOf(chosenAnswer, chosenSpan)}/>
		</PanelGroup>
	</div>
</ConsoleRouteFrame>
