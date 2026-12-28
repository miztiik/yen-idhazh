<script lang="ts">
	/** Count saved terminal article failures for all feeds or the selected feed. */
	import { grouped } from '$lib/charts/series';
	import { hardwareSlots } from '$lib/console/machine/hardware-slots';
	import type { Range } from '$lib/console/queries/window';
	import type { ChartConfig } from '$lib/server/config';
	import { datesOf, evidenceOf, rowsOf, type Answer } from '../record';
	import type { ActiveFeed } from './active-feeds';
	import { articleFailureReasons } from './article-evidence';
	import CurationTrend from './CurationTrend.svelte';
	import { useCurationGrain } from './curation-grain.svelte';
	import { recordedRun } from './feed-evidence';
	import { failureTrend, reasonTotals } from './trend';

	let { answer, range, chart, feed, reasons }: {
		answer: Answer; range: Range | null; chart: ChartConfig;
		feed: ActiveFeed | undefined; reasons: number;
	} = $props();
	const grain = useCurationGrain();
	const slots = $derived(hardwareSlots(rowsOf(answer), range ? datesOf(range) : [],
		grain.value, (row) => ({ date: row.date, runId: recordedRun(row) })));
	const failures = $derived(slots.map(({ rows }) => articleFailureReasons(rows, feed?.id)));
	const totals = $derived(reasonTotals(failures));
	const total = $derived(totals.reduce((sum, [, value]) => sum + value, 0));
	const count = (value: number) => grouped(value, chart.number_format);
</script>

<CurationTrend id="article-failure-reasons" anchor="article-failure-reasons" title="Article failures by reason"
	{answer} notes={evidenceOf(answer, range)} {slots} parts={failureTrend(failures, reasons, 'Recorded failures')}
	{chart} {grain} note={feed === undefined ? 'Planner failure records across all feeds.' : `Selected feed: ${feed.label}`}
	empty="No planner rejection records are available for this window."
	facts={failures.map((rows) => rows === null ? [] : [{ label: 'Final article failures', value: count(rows.length) }])}
	help={[`The chart names the top ${reasons} reasons; the full list below includes every recorded reason in the window. The feed picker in Publication by feed also scopes this chart.`,
		'An article has one final outcome per processing attempt, after retries and alternate profiles finish. The same address can appear in more than one run. Individual failed requests belong in Article request attempts, not this chart.',
		'Age, capacity and duplicate URL exclusions are not counted.',
		'HTTP 429 means rate limited. It is separate from HTTP 403, 404, 410, and paywall or blocked records without a more specific HTTP status.']}>
	{#snippet footer()}
		{#if totals.length > 0}
			<details>
				<summary>All reasons in the window &middot; {count(total)} {total === 1 ? 'failure' : 'failures'}</summary>
				<dl>
					{#each totals as [reason, value] (reason)}
						<dt>{reason}</dt><dd class="tabular-nums">{count(value)}</dd>
					{/each}
				</dl>
			</details>
		{:else if failures.some((group) => group !== null)}
			<p class="reason-note">No terminal article failures recorded for this selection.</p>
		{/if}
	{/snippet}
</CurationTrend>

<style>
	details, .reason-note { margin: var(--space-3) 0 0; color: var(--color-text-secondary); font-size: var(--console-small-size); }
	summary { cursor: pointer; }
	dl {
		display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-1) var(--space-4);
		max-inline-size: var(--zone-aside); margin: var(--space-2) 0 0;
	}
	dd { margin: 0; text-align: end; color: var(--color-text); }
</style>
