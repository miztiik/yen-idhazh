<script lang="ts">
	/** Name each outcome mark, explain it on demand and count it for the day shown. */
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import OutcomeSwatch from '$lib/console/operations/OutcomeSwatch.svelte';
	import type { OutcomeMark } from './canary-outcome-marks';

	let { entries, changed = false }: {
		entries: readonly { outcome: string; mark: OutcomeMark; count: number }[];
		/** True where the chart draws a dotted line for a setting change. */
		changed?: boolean;
	} = $props();
</script>

<p class="key" data-canary-key>
	{#each entries as { outcome, mark, count } (outcome)}
		<span data-canary-outcome={outcome}>
			<OutcomeSwatch paint={mark} />
			<ChartMethod label={`About ${mark.label}`} text={mark.label}>
				{#snippet children()}<p>{mark.help}</p>{/snippet}
			</ChartMethod>
			<b>{count}</b>
		</span>
	{/each}
	{#if changed}
		<span><i class="change" aria-hidden="true"></i> Something changed</span>
	{/if}
</p>

<style>
	.key {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-3);
		margin: var(--space-2) 0;
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
	}
	span { display: inline-flex; align-items: center; gap: var(--space-1); line-height: 1.2; }
	b { color: var(--color-text); font-variant-numeric: tabular-nums; }
	.change { display: inline-block; block-size: var(--space-3); border-inline-start: 1px dashed var(--color-text-tertiary); }
</style>
