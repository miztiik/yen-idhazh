<script lang="ts">
	/** Which stories did the newest run offer, and why was one picked? */
	import type { ThinkleRunsRow } from '../../../../../packages/common-contracts/src/schemas/thinkle-runs-row.schema.ts';
	import Panel from '$lib/components/Panel.svelte';
	import { longDate } from '$lib/format';
	import { outOf100 } from './thinkle-record';

	let { run, labels, loading, empty }: {
		run: ThinkleRunsRow | null;
		labels: Readonly<Record<string, string>>;
		loading: boolean;
		empty: string | null;
	} = $props();

	const first = $derived(run?.stories.find((story) => story.item_id === run?.picks[0]) ?? null);
	const written = $derived(run?.stories.find((story) => story.item_id === run?.written_item_id) ?? null);
	const factors = $derived(run?.stories[0]?.factors.map((factor) => factor.name) ?? []);
	const byRank = $derived(run === null ? [] : [...run.stories].sort((left, right) => left.rank - right.rank));
	const share = (value: number | undefined) => (value === undefined ? '-' : String(outOf100(value)));
</script>

<Panel id="thinkle-choice" title="Stories read and the pick" note="The newest run that read stories" {loading} wide
	question="Which stories could the thinkle have been about, and why this one?">
	{#if empty !== null}
		<p class="note">{empty}</p>
	{:else if run === null}
		<p class="note">No run in these days had a story to read.</p>
	{:else}
		<p class="note">{longDate(run.date)} UTC</p>
		<p data-thinkle-counts>
			{run.items_in_day} stories in the day, {run.items_set_aside} set aside, {run.items_eligible} eligible,
			{#if run.items_screened != null}{run.items_screened} screened by the model,{/if}
			{run.items_sent} read by the pick.
		</p>
		{#if first !== null}
			<p><strong>Picked by {run.pick_by === 'model' ? 'the model' : 'code'}:</strong> {first.title}</p>
			{#if run.pick_reason}<p class="note">{run.pick_reason}</p>{/if}
		{/if}
		{#if written !== null && written.item_id !== first?.item_id}
			<p data-thinkle-written><strong>Written about:</strong> {written.title} (the first pick's thinkle was refused)</p>
		{/if}
		<details>
			<summary>The {run.stories.length} stories read, scores out of 100</summary>
			<div class="scroll">
				<table>
					<thead>
						<tr>
							<th scope="col">Rank</th>
							<th scope="col">Story</th>
							{#each factors as name (name)}<th scope="col">{labels[name] ?? name}</th>{/each}
							<th scope="col">Factor score</th>
							<th scope="col">Model rating</th>
						</tr>
					</thead>
					<tbody>
						{#each byRank as story (story.item_id)}
							<tr class:picked={story.item_id === first?.item_id}>
								<td>{story.rank}</td>
								<th scope="row">{story.title}</th>
								{#each factors as name (name)}
									<td>{share(story.factors.find((factor) => factor.name === name)?.value)}</td>
								{/each}
								<td>{outOf100(story.score)}</td>
								<td>{share(story.rating ?? undefined)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</details>
	{/if}
</Panel>

<style>
	p { margin: 0; }
	.note { color: var(--color-text-secondary); font-size: var(--console-small-size); }
	summary { cursor: pointer; }
	.scroll { overflow-x: auto; }
	table { border-collapse: collapse; font-size: var(--console-small-size); font-variant-numeric: tabular-nums; }
	th, td { padding: var(--space-1) var(--space-2); border-block-end: 1px solid var(--color-rule); text-align: end; }
	thead th { font-weight: 600; white-space: nowrap; }
	tbody th { text-align: start; font-weight: 400; min-inline-size: 16rem; }
	tr.picked { background: var(--color-surface-raised); font-weight: 600; }
</style>
