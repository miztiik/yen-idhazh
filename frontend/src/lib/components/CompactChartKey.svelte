<script lang="ts">
	/** Present the selected values and their marks together, without repeating the date axis. */
	import type { ReadoutLine } from '$lib/charts/readout';
	import DeviationIcon from './DeviationIcon.svelte';

	let { groups, subject, note, showSubject = false }: {
		groups: readonly (readonly (ReadoutLine & { mark?: 'dash' | 'outline' | 'deviations' })[])[];
		subject: string;
		note?: string;
		showSubject?: boolean;
	} = $props();
</script>

<div class="compact-key" aria-live="polite" data-compact-chart-key>
	<span class:sr-only={!showSubject} class="key-subject">{subject}</span>
	{#each groups as entries, index (index)}
		{#if entries.length > 0}
		<dl>
			{#each entries as entry (entry.label)}
				<div data-readout-row={entry.label}>
					<dt>{#if entry.mark === 'deviations'}<span class="deviation-marks"><DeviationIcon side="high" /><DeviationIcon side="low" /></span>{:else if entry.swatch}<span aria-hidden="true" class="swatch" data-mark={entry.mark} style:--swatch={entry.swatch}></span>{/if}{entry.label}</dt>
					<dd>{entry.value}</dd>
				</div>
			{/each}
		</dl>
		{/if}
	{/each}
	{#if note}<p>{note}</p>{/if}
</div>

<style>
	.compact-key {
		display: grid;
		gap: var(--space-1);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-sm);
		background: var(--color-surface-sunken);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		font-variant-numeric: tabular-nums;
	}
	dl { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-2) var(--space-4); margin: 0; }
	dl + dl { margin-block-start: var(--space-1); }
	.key-subject:not(.sr-only) { display: block; margin-block-end: var(--space-1); color: var(--color-text-secondary); }
	dl > div { display: inline-flex; align-items: baseline; gap: var(--space-1); }
	dt, p { color: var(--color-text-secondary); }
	dd { margin: 0; color: var(--color-text); font-weight: var(--console-panel-title-weight); }
	p { margin: 0; }
	.swatch { position: relative; display: inline-block; inline-size: var(--space-2); block-size: var(--space-2); margin-inline-end: var(--space-1); border-radius: 2px; background: var(--swatch); }
	.swatch[data-mark='outline'] { border: 1px solid var(--swatch); background: none; }
	.swatch[data-mark='dash'] { inline-size: var(--space-3); background: none; }
	.swatch[data-mark='dash']::after { content: ''; position: absolute; inset: 50% 0 auto; border-block-start: 1px dashed var(--swatch); }
	.deviation-marks { display: inline-flex; margin-inline-end: var(--space-1); vertical-align: -0.1em; }
</style>
