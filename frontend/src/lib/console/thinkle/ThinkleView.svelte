<script lang="ts">
	/** One view of Thinkle's runs, mounted on its own page and as an Operations tab; no words, no drawing. */
	import { daysInWindow, type TimeWindow } from '$lib/charts/viewport';
	import type { OperationReading } from '$lib/console/operations/operation-reads.svelte';
	import { routeConsole, routeKnobs } from '$lib/console/route-console';
	import { rowsOf, stateOf } from '$lib/console/voices/record';
	import ThinkleChoicePanel from './ThinkleChoicePanel.svelte';
	import ThinkleInfluencePanel from './ThinkleInfluencePanel.svelte';
	import ThinkleRunsPanel from './ThinkleRunsPanel.svelte';
	import ThinkleSpreadPanel from './ThinkleSpreadPanel.svelte';
	import ThinkleVerdictsPanel from './ThinkleVerdictsPanel.svelte';
	import { parseThinkleRuns } from './thinkle-record';

	let { viewport, reading }: { viewport: TimeWindow | null; reading: OperationReading } = $props();

	const panels = routeConsole('thinkle').panel_groups.flatMap((group) => group.panels);
	const knobs = routeKnobs('thinkle', ['factor_present_at', 'influence_min_days', 'influence_z']);

	const calendar = $derived(viewport === null ? [] : daysInWindow(viewport));
	const parsed = $derived(parseThinkleRuns(rowsOf(reading.answer)));
	const state = $derived(viewport === null ? 'loading' : stateOf(reading.answer));
	const through = $derived(reading.answer !== 'pending' && 'through' in reading.answer ? reading.answer.through : null);
	const first = $derived(reading.answer !== 'pending' && 'first' in reading.answer ? reading.answer.first : null);
	/** Days before the record began are not days Thinkle missed. */
	const recorded = $derived(first === null ? calendar : calendar.filter((day) => day >= first));
	const runs = $derived(calendar.flatMap((day) => parsed.byDay.get(day) ?? []));
	const newest = $derived([...runs].reverse());
	const loading = $derived(state === 'loading');
	const empty = $derived(
		state === 'unreachable' ? 'Thinkle run records did not arrive.'
			: state === 'missing' ? 'No Thinkle run has been recorded.'
				: !loading && runs.length === 0 ? `No Thinkle run in these ${calendar.length} days.` : null
	);

	$effect(() => {
		if (parsed.ignored) console.warn(`[thinkle] ${parsed.ignored} unreadable run rows were skipped.`);
	});
</script>

{#each panels as id (id)}
	{#if id === 'thinkle-runs-by-day'}
		<ThinkleRunsPanel calendar={recorded} byDay={parsed.byDay} {through} shownToReaders={__THINKLE__.show_to_readers}
			{loading} {empty} />
	{:else if id === 'thinkle-verdicts'}
		<ThinkleVerdictsPanel run={newest.find((run) => run.is_satire !== null) ?? null} {loading} {empty} />
	{:else if id === 'thinkle-choice'}
		<ThinkleChoicePanel run={newest.find((run) => run.stories.length > 0) ?? null}
			labels={__THINKLE__.factor_labels} {loading} {empty} />
	{:else if id === 'thinkle-score-spread'}
		<ThinkleSpreadPanel {runs} {loading} {empty} />
	{:else if id === 'thinkle-influence'}
		<ThinkleInfluencePanel {runs} presentAt={knobs.factor_present_at} minDays={knobs.influence_min_days}
			z={knobs.influence_z} labels={__THINKLE__.factor_labels} {loading} {empty} />
	{/if}
{/each}
