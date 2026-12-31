<script lang="ts">
	/** How did the newest judged thinkle fare on each check and quality? */
	import type { ThinkleRunsRow } from '../../../../../packages/common-contracts/src/schemas/thinkle-runs-row.schema.ts';
	import Panel from '$lib/components/Panel.svelte';
	import { longDate } from '$lib/format';
	import { outOf100 } from './thinkle-record';

	let { run, loading, empty }: { run: ThinkleRunsRow | null; loading: boolean; empty: string | null } = $props();

	const QUALITIES = [
		['Overall', 'composite'], ['Funny', 'funny'], ['Bite', 'bite'], ['Clear', 'clarity'], ['Fits the story', 'fit']
	] as const;
	const checks = $derived(run === null ? [] : [
		['Satire', run.is_satire ? 'Yes' : 'No'],
		['Real names', run.names_flagged === 0 ? 'None caught' : `${run.names_flagged} caught`],
		['Punches down', run.punches_down ? 'Yes' : 'No'],
		['Hidden line', run.hidden_adds ? 'Adds a turn' : 'Dropped or none']
	]);
</script>

<Panel id="thinkle-verdicts" title="Checks and scores" note="The newest judged run" {loading}
	question="Did the newest thinkle pass each check, and how strong was it?">
	{#if empty !== null}
		<p class="note">{empty}</p>
	{:else if run === null}
		<p class="note">No run in these days reached the judge.</p>
	{:else}
		<p class="note">{longDate(run.date)} UTC</p>
		<dl class="checks">
			{#each checks as [name, value] (name)}
				<dt>{name}</dt>
				<dd>{value}</dd>
			{/each}
		</dl>
		<ul class="bars">
			{#each QUALITIES as [label, key] (key)}
				{@const value = run[key]}
				<li>
					<span>{label}</span>
					<span class="track">
						{#if value !== null}<span class="fill" style:inline-size="{outOf100(value)}%"></span>{/if}
					</span>
					<span class="figure">{value === null ? 'Not scored' : `${outOf100(value)} out of 100`}</span>
				</li>
			{/each}
		</ul>
	{/if}
</Panel>

<style>
	p, dl, dd { margin: 0; }
	.note { color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.checks {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: var(--space-1) var(--space-3);
		margin-block: var(--space-2);
	}
	dt { color: var(--color-text-secondary); }
	.bars { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-1); }
	.bars li {
		display: grid;
		grid-template-columns: 8rem minmax(0, 1fr) max-content;
		align-items: center;
		gap: var(--space-2);
	}
	.track { block-size: var(--space-2); background: var(--color-surface-raised); border: 1px solid var(--color-rule); }
	.fill { display: block; block-size: 100%; background: var(--chart-measure); }
	.figure { font-variant-numeric: tabular-nums; font-size: var(--console-small-size); }
</style>
