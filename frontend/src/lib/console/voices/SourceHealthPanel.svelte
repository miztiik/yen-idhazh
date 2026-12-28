<script lang="ts">
	/** Chart what the sources offered and what got published, with the state each source was saved in. */
	import { base } from '$app/paths';
	import { grouped } from '$lib/charts/series';
	import CompactChartKey from '$lib/components/CompactChartKey.svelte';
	import { consoleKnobs, routePolarity } from '$lib/console/route-console';
	import type { ChartConfig } from '$lib/server/config';
	import MixPanel from './MixPanel.svelte';
	import { useMixView } from './mix-view.svelte';
	import type { sourceHealth } from './source-health';
	import { yieldChart, yieldSlots } from './source-yield';

	let { census, chart }: { census: ReturnType<typeof sourceHealth>; chart: ChartConfig } = $props();

	const count = (value: number) => grouped(value, chart.number_format);
	const floor = consoleKnobs().min_attempts_for_rate;
	const { 'source-health': polarity } = routePolarity('voices', ['source-health']);
	const stateFills = {
		answering: 'var(--chart-run-planned)', failing: 'var(--chart-run-failed)', resting: 'var(--chart-run-warning)',
		never_asked: 'var(--color-text-tertiary)', unavailable: 'var(--color-rule-strong)'
	};

	const days = $derived(census === null ? [] : yieldSlots(census.view));
	const mix = useMixView(() => ({
		days: days.length,
		dayOnly: true,
		slots: () => days,
		state: census === null ? 'missing' : census.view.sources.length === 0 ? 'quiet' : 'ready',
		loading: false,
		notes: []
	}), (slot) => slot.offered > 0, floor, () => chart);
	const charts = $derived(census === null ? [] : [yieldChart(days, census.view.yield_readable, floor)]);
	const help = $derived([
		'An offer is one planned address on a complete UTC day, counted once however many runs tried it, plus each article refused that day for a reason the source owns. Today is not counted.',
		'Lost to the source: offers the source\'s own fault kept out. Other unpublished: offers left out for any other reason.',
		...(census === null || census.named.length === 0 ? [] : [`Not answering: ${census.named
			.map(({ title, state }) => `${title} (${state})`).join(', ')}${census.hidden > 0 ? ` and ${census.hidden} more` : ''}.`]),
		...(census === null || census.view.yield_readable ? [] : [
			`The record is under the ${census.view.min_complete_days} complete days a yield judgement needs, so these are counts, not a rate.`
		])
	]);
</script>

{#snippet states()}
	{#if census !== null}
		<p class="census-count">{count(census.view.sources.length)} sources</p>
		<CompactChartKey subject="Source states" groups={[
			census.availability.map((entry) => ({ label: entry.label, value: count(entry.count), swatch: stateFills[entry.id] })),
			[{ label: 'Retired', value: count(census.retired), swatch: 'var(--color-text-tertiary)', mark: 'outline' }]
		]} />
		<p class="notes" data-window-exempt="source-health">Saved by run {census.view.run_id}, so the window control does not change it. Detail: <a href="{base}/console/data-explorer/">Data Explorer</a>, <code>feed-health-state</code>.</p>
	{/if}
{/snippet}

<MixPanel id="source-health" title="Source health and yield" {help} {charts} {polarity} view={mix.view}
	empty="No complete day has an offer from any source yet." footer={states} />

<style>
	.census-count { margin-block: var(--space-3) var(--space-1); color: var(--color-text-secondary); font-size: var(--text-sm); }
	.notes { margin-block: var(--space-2) 0; color: var(--color-text-secondary); font-size: var(--text-sm); overflow-wrap: anywhere; }
	.notes a { text-decoration: underline; text-underline-offset: 0.15em; }
</style>
