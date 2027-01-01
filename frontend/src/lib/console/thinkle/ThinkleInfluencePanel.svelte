<script lang="ts">
	/** Which factors does the model lean towards when it rates and picks? */
	import type { ThinkleRunsRow } from '../../../../../packages/common-contracts/src/schemas/thinkle-runs-row.schema.ts';
	import Panel from '$lib/components/Panel.svelte';
	import { factorLeans, leanOf, type Share } from './thinkle-influence';
	import { outOf100 } from './thinkle-record';

	let { runs, presentAt, minDays, z, labels, loading, empty }: {
		runs: readonly ThinkleRunsRow[];
		presentAt: number;
		minDays: number;
		z: number;
		labels: Readonly<Record<string, string>>;
		loading: boolean;
		empty: string | null;
	} = $props();

	const WORDS = { towards: 'Leans towards', away: 'Leans away', chance: 'About chance' } as const;
	const leans = $derived(factorLeans(runs, presentAt));
	const rating = (value: number | null) => (value === null ? '-' : String(outOf100(value)));
	const verdict = (share: Share) => WORDS[leanOf(share, z)];
</script>

<Panel id="thinkle-influence" title="Pick leanings by trait" note="Days the model picked, figures out of 100"
	{loading} question="Which story traits move the model's ratings and picks more than chance would?">
	{#if empty !== null}
		<p class="note">{empty}</p>
	{:else if leans.days < minDays}
		<p data-thinkle-waiting>Needs {minDays} days of model picks; {leans.days} so far.</p>
	{:else}
		<table>
			<thead>
				<tr>
					<th scope="col">Trait</th>
					<th scope="col">Rated with it</th>
					<th scope="col">Rated without</th>
					<th scope="col">Picked with it</th>
					<th scope="col">By chance</th>
					<th scope="col">Lean</th>
				</tr>
			</thead>
			<tbody>
				{#each leans.factors as factor (factor.name)}
					<tr>
						<th scope="row">{labels[factor.name] ?? factor.name}</th>
						<td>{rating(factor.ratingWith)}</td>
						<td>{rating(factor.ratingWithout)}</td>
						<td>{outOf100(factor.picked)}</td>
						<td>{outOf100(factor.chance)}</td>
						<td>{verdict(factor)}</td>
					</tr>
				{/each}
				<tr>
					<th scope="row">Shown first</th>
					<td>-</td>
					<td>-</td>
					<td>{outOf100(leans.shownFirst.picked)}</td>
					<td>{outOf100(leans.shownFirst.chance)}</td>
					<td>{verdict(leans.shownFirst)}</td>
				</tr>
			</tbody>
		</table>
	{/if}
</Panel>

<style>
	p { margin: 0; }
	.note { color: var(--color-text-secondary); font-size: var(--console-small-size); }
	table { border-collapse: collapse; font-size: var(--console-small-size); font-variant-numeric: tabular-nums; }
	th, td { padding: var(--space-1) var(--space-2); border-block-end: 1px solid var(--color-rule); text-align: end; }
	tbody th { text-align: start; font-weight: 400; }
</style>
