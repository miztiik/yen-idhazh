<script lang="ts">
	/** Which publishers supplied the published articles in the selected window? */
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import ConsoleRouteFrame from '$lib/components/ConsoleRouteFrame.svelte';
	import PanelGroup from '$lib/components/PanelGroup.svelte';
	import { usePanelReads } from '$lib/console/panel-read.svelte';
	import { publishedArticlesQuery, selectedPublishersQuery } from '$lib/console/queries/voices';
	import { consoleKnobs, routeConsole, routeKnobs, routePolarity } from '$lib/console/route-console';
	import MixPanel from '$lib/console/voices/MixPanel.svelte';
	import PublisherBreadthPanel from '$lib/console/voices/PublisherBreadthPanel.svelte';
	import { articleSlots } from '$lib/console/voices/article-mix';
	import { useMixView } from '$lib/console/voices/mix-view.svelte';
	import { withPublishers } from '$lib/console/voices/publisher-articles';
	import { publisherBreadth, type BreadthRules } from '$lib/console/voices/publisher-breadth';
	import { datesOf, evidenceOf, rowsOf, stateOf } from '$lib/console/voices/record';
	import { voicesTabHref, voicesTabs } from '$lib/console/voices/tabs';
	import { topPublishersChart } from '$lib/console/voices/top-publishers';
	import { useConsoleUtcDay } from '$lib/console/window-slot';

	let { data } = $props();
	const console = consoleKnobs();
	const floor = console.min_attempts_for_rate;
	const [group] = routeConsole('voices').panel_groups;
	const knobs = routeKnobs('voices', ['top_voices', 'publisher_identified_min_pct',
		'breadth_history_days', 'breadth_min_prior_days', 'breadth_stddev_multiplier']);
	const rules: BreadthRules = {
		history: knobs.breadth_history_days, minimum: knobs.breadth_min_prior_days,
		multiplier: knobs.breadth_stddev_multiplier, minIdentifiedPct: knobs.publisher_identified_min_pct
	};
	const panelIds = ['top-publishers', 'publisher-breadth'] as const;
	const polarity = routePolarity('voices', panelIds);
	const tabs = voicesTabs(base);
	const today = useConsoleUtcDay();
	const read = usePanelReads({ published: publishedArticlesQuery, selected: selectedPublishersQuery },
		panelIds, rules.history);

	const articles = $derived(withPublishers(rowsOf(read.reads.published.answer), rowsOf(read.reads.selected.answer)));
	// The read reaches back past the window so the first days have a history to compare with.
	const calendar = $derived(read.reads.published.range === null ? [] : datesOf(read.reads.published.range));
	const visible = $derived(calendar.slice(-read.days));
	const breadth = $derived(publisherBreadth(articleSlots(articles, calendar, 'day'), today(), rules)
		.slice(-read.days));
	const panelState = $derived.by(() => {
		const published = stateOf(read.reads.published.answer);
		const selected = stateOf(read.reads.selected.answer);
		if (published === 'loading' || selected === 'loading') return 'loading';
		// A quiet selection record leaves names unrecorded, which the panels already say.
		return published !== 'ready' || selected === 'quiet' ? published : selected;
	});
	const notes = $derived.by(() => {
		const unnamed = breadth.filter((day) => day.articles > 0 && day.publishers === null).length;
		return [...new Set([
			...evidenceOf(read.reads.published.answer, read.reads.published.range),
			...evidenceOf(read.reads.selected.answer, read.reads.selected.range),
			...(unnamed === 0 ? [] : [`Publisher names cover less than ${rules.minIdentifiedPct}% of articles on ${unnamed} of these days, so those days are blank.`])
		])];
	});
	const mix = useMixView(() => ({
		days: visible.length, slots: (grain) => articleSlots(articles, visible, grain),
		state: panelState, loading: false, notes
	}), (slot) => slot.rows.length > 0, floor, () => data.chart, 'day');
	const chart = $derived(topPublishersChart(mix.view.slots, knobs.top_voices, floor,
		rules.minIdentifiedPct, data.publishers));
</script>

<svelte:head><title>Voices &mdash; Console &mdash; {data.ui.site_title}</title></svelte:head>
<ConsoleRouteFrame route="voices" days={read.days} presets={console.window_presets} ready={read.ready}
	busy={read.busy} answers={read.answers} through={read.through} shimmerAfterMs={console.shimmer_after_ms}
	onWindowChange={read.selectWindow} onRetry={read.retry} sourceNotes={read.sourceNotes}
	{tabs} activeTab="voices" tabsLabel="Voices sections"
	onTabSelect={(id) => void goto(voicesTabHref(id, base), { noScroll: true, keepFocus: true })}>
	<div role="tabpanel" aria-labelledby="route-tab-voices">
		<PanelGroup id={group.id} title={group.title} panels={group.panels.length} onVisible={read.reveal}>
			<MixPanel id="top-publishers" title="Top publishers" view={mix.view} charts={[chart]}
				polarity={polarity['top-publishers']}
				help={[`Published articles by the publisher recorded when each was selected. Every bar ranks its own ${knobs.top_voices} largest publishers, the largest at the bottom, so a colour means a rank rather than one publisher.`,
					'A bar\u2019s height is their share of everything published, the same as the headline; the key counts the other publishers together.']} />
			<PublisherBreadthPanel days={breadth} chart={data.chart} {rules} polarity={polarity['publisher-breadth']}
				recordState={panelState} {notes} />
		</PanelGroup>
	</div>
</ConsoleRouteFrame>
