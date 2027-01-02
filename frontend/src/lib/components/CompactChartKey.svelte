<script lang="ts">
	/** Present the selected values and their marks together, without repeating the date axis. */
	import type { ReadoutLine } from '$lib/charts/readout';
	import DeviationIcon from '$lib/charts/flag-deviations/DeviationIcon.svelte';
	import { deviationPaint } from '$lib/charts/flag-deviations/draw-mark';
	import type { MovementPolarity } from '$lib/charts/theme';
	import OutcomeSwatch from '$lib/console/operations/OutcomeSwatch.svelte';
	import type { Snippet } from 'svelte';

	let { groups, subject, note, context }: {
		groups: readonly (readonly (ReadoutLine & { mark?: 'dash' | 'outline' | 'stripe-diagonal' | 'deviations';
			/** Which way is good for the measure whose deviation marks this key names. */
			polarity?: MovementPolarity })[])[];
		subject: string;
		note?: string;
		/** Put a date or pin in the same reading as its values. */
		context?: Snippet;
	} = $props();
</script>

<div class="compact-key" class:with-context={context !== undefined} aria-live="polite" data-compact-chart-key>
	{#if context}<div class="key-context">{@render context()}</div>{:else}<span class="sr-only">{subject}</span>{/if}
	{#each groups as entries, index (index)}
		{#if entries.length > 0}
		<dl>
			{#each entries as entry (entry.label)}
				<div data-readout-row={entry.label}>
					<dt>{#if entry.mark === 'deviations'}<span class="deviation-marks"><DeviationIcon side="high" paint={deviationPaint('high', entry.polarity)} /><DeviationIcon side="low" paint={deviationPaint('low', entry.polarity)} /></span>{:else if entry.swatch && entry.mark === 'stripe-diagonal'}<OutcomeSwatch paint={{ fill: entry.swatch, pattern: 'stripe-diagonal' }} />{:else if entry.swatch}<span aria-hidden="true" class="swatch" data-mark={entry.mark} style:--swatch={entry.swatch}></span>{/if}<span>{entry.label}</span></dt>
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
	dl { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); margin: 0; }
	.with-context { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); }
	.key-context { color: var(--color-text-secondary); }
	dl > div, dt { display: inline-flex; align-items: center; gap: var(--space-1); }
	dt, p { color: var(--color-text-secondary); }
	dd { margin: 0; color: var(--color-text); font-weight: var(--console-panel-title-weight); }
	p { margin: 0; }
	.swatch { position: relative; display: inline-block; flex: none; inline-size: var(--space-2); block-size: var(--space-2); border-radius: 2px; background: var(--swatch); }
	.swatch[data-mark='outline'] { border: 1px solid var(--swatch); background: none; }
	.swatch[data-mark='dash'] { inline-size: var(--space-3); background: none; }
	.swatch[data-mark='dash']::after { content: ''; position: absolute; inset: 50% 0 auto; border-block-start: 1px dashed var(--swatch); }
	.deviation-marks { display: inline-flex; margin-inline-end: var(--space-1); vertical-align: -0.1em; }
</style>
