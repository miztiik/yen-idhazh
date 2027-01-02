<script lang="ts">
	/** Where did each day's pick sit among the scores of the stories read? */
	import type { ThinkleRunsRow } from '../../../../../packages/common-contracts/src/schemas/thinkle-runs-row.schema.ts';
	import { spreadPaint } from '$lib/charts/d3/spread-paint';
	import Panel from '$lib/components/Panel.svelte';
	import { dayMonth } from '$lib/format';
	import { outOf100 } from './thinkle-record';

	let { runs, loading, empty }: { runs: readonly ThinkleRunsRow[]; loading: boolean; empty: string | null } = $props();

	const days = $derived(runs.flatMap((run) => {
		const first = run.stories.find((story) => story.item_id === run.picks[0]);
		if (first === undefined) return [];
		const scores = run.stories.map((story) => story.score);
		return [{
			date: run.date, low: outOf100(Math.min(...scores)), high: outOf100(Math.max(...scores)),
			pick: outOf100(first.score), top: first.score === Math.max(...scores)
		}];
	}));
	const topPicked = $derived(days.filter((day) => day.top).length);
</script>

<Panel id="thinkle-score-spread" title="Score range" note="Factor score out of 100, the pick marked" {loading}
	question="Does the model's pick score high on the factors, or low?">
	{#if empty !== null}
		<p class="note">{empty}</p>
	{:else if days.length === 0}
		<p class="note">No run in these days picked a story.</p>
	{:else}
		<p data-thinkle-top>The highest-scoring story was picked {topPicked} of {days.length} times.</p>
		<ul>
			{#each days as day (day.date)}
				<li>
					<span>{dayMonth(day.date)}</span>
					<span class="track">
						<span class="band" style:background={spreadPaint('--chart-measure')} style:inset-inline-start="{day.low}%"
							style:inline-size="{day.high - day.low}%"></span>
						<span class="pick" style:inset-inline-start="{day.pick}%"></span>
					</span>
					<span class="figure">{day.low} to {day.high}, pick {day.pick}</span>
				</li>
			{/each}
		</ul>
	{/if}
</Panel>

<style>
	p { margin: 0; }
	.note { color: var(--color-text-secondary); font-size: var(--console-small-size); }
	ul { list-style: none; margin: var(--space-2) 0 0; padding: 0; display: grid; gap: var(--space-1); }
	li {
		display: grid;
		grid-template-columns: 4rem minmax(0, 1fr) max-content;
		align-items: center;
		gap: var(--space-2);
		font-variant-numeric: tabular-nums;
		font-size: var(--console-small-size);
	}
	.track {
		position: relative;
		block-size: var(--space-3);
		background: var(--color-surface-raised);
		border: 1px solid var(--color-rule);
	}
	.band, .pick { position: absolute; inset-block: 0; }
	.pick { inline-size: var(--space-1); background: var(--chart-measure); transform: translateX(-50%); }
</style>
