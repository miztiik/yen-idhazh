<script lang="ts">
	/** Show how recorded score parts add up across slots and for their top selections. */
	import { grouped } from '$lib/charts/series';
	import { hardwareSlots, slotLabel } from '$lib/console/machine/hardware-slots';
	import type { ChartConfig } from '$lib/server/config';
	import { useCurationGrain } from './curation/curation-grain.svelte';
	import CurationTrend from './curation/CurationTrend.svelte';
	import { recordedRun } from './curation/feed-evidence';
	import type { TrendPart } from './curation/trend';
	import { wordOf, type Answer } from './record';
	import { averageSelection, formatSelectionScore as score, topSelections, type SelectionEvidence } from './why-chosen';

	let { answer, notes, chart, rows, dates, cap, sourceName }: {
		answer: Answer; notes: readonly string[]; chart: ChartConfig; rows: readonly SelectionEvidence[];
		dates: readonly string[]; cap: number; sourceName: (row: SelectionEvidence['row']) => string;
	} = $props();
	const grain = useCurationGrain();
	const slots = $derived(hardwareSlots(rows, dates, grain.value, ({ row }) => ({ date: row.date, runId: recordedRun(row) })));
	const averages = $derived(slots.map(({ rows }) => averageSelection(rows)));
	const parts: TrendPart[] = $derived([
		{ label: 'Selection score', token: '--chart-measure', values: averages.map((slot) => slot?.marginal ?? null) },
		{ label: 'Base score', token: '--chart-segment-3', dash: '6 3', values: averages.map((slot) => slot?.base ?? null) },
		{ label: 'Repeat penalties', token: '--chart-run-failed', dash: '3 2', values: averages.map((slot) => slot === null ? null : slot.website + slot.feed) },
		{ label: 'First-use bonus', token: '--chart-segment-2', dash: '2 3', values: averages.map((slot) => slot?.novelty ?? null) }
	]);
	const signed = (value: number) => `${value > 0 ? '+' : ''}${score(value)}`;
	const count = (value: number) => grouped(value, chart.number_format);
</script>

<CurationTrend id="why-chosen" title="How selection scores add up" {answer} {notes} {slots} {chart} {grain} {parts}
	stacked={false} valueFormat={score}
	facts={averages.map((slot, index) => slot === null ? [] : [{ label: 'Complete scores', value: `${count(slot.count)} of ${count(slots[index].rows.length)}` }])}
	detail={averages.map((slot) => slot === null ? [] : [
		{ label: 'Feed authority', value: score(slot.authority) }, { label: 'Recency', value: score(slot.recency) },
		{ label: 'Article pass adjustment', value: signed(slot.pass) }, { label: 'Article substance', value: signed(slot.substance) },
		{ label: 'Website repeat', value: signed(slot.website) }, { label: 'Feed repeat', value: signed(slot.feed) }
	])}
	help={['Base score combines feed authority, recency, the article pass adjustment and article substance. Add the signed website and feed repeat penalties and the first-use bonus to get the selection score, from 0 to 1. A repeat penalty takes away no more than the article had.', 'Each point averages the same selections with complete score parts. These describe what won a planner slot, not the quality of a published article.', `The list shows up to ${cap} distinct articles with the highest complete scores in the latest recorded or pinned slot.`]}>
	{#snippet footer(at)}
		{#if at !== null}
			<table>
				<caption>Top selected articles &middot; {slotLabel(slots, at)}</caption>
				<thead><tr><th scope="col">Article</th><th scope="col">Selection score</th></tr></thead>
				<tbody>{#each topSelections(slots[at].rows, cap) as { row, parts } (row)}
					<tr>
						<td>
							<strong>{wordOf(row.title, 'Title not recorded')}</strong>
							<small>{sourceName(row)}{#if typeof row.editorial_rank === 'number'} &middot; Slot {row.editorial_rank}{/if}</small>
						</td>
						<td>
							<strong class="tabular-nums">{score(parts.marginal)}</strong>
							<small>Base {score(parts.base)} &middot; Repeat {signed(parts.website + parts.feed)} &middot; First use {signed(parts.novelty)}</small>
						</td>
					</tr>
				{/each}</tbody>
			</table>
		{:else if rows.length > 0}
			<p class="score-note">No complete score breakdown was recorded in this window.</p>
		{/if}
	{/snippet}
</CurationTrend>

<style>
	table { width: 100%; margin-top: var(--space-4); border-collapse: collapse; font-size: var(--console-body-size); }
	caption { text-align: left; font-weight: var(--console-panel-title-weight); margin-bottom: var(--space-1); }
	th, td { padding: var(--space-2) var(--space-1) var(--space-2) 0; text-align: left; vertical-align: top; border-bottom: 1px solid var(--color-rule); }
	th:last-child, td:last-child { text-align: right; }
	td:first-child { overflow-wrap: anywhere; }
	strong { font-weight: var(--console-panel-title-weight); }
	small, .score-note { color: var(--color-text-secondary); font-size: var(--console-small-size); }
	small { display: block; margin-top: var(--space-1); }
	.score-note { margin: var(--space-2) 0 0; }
</style>
