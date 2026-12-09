<script lang="ts">
	/** Choose the shared console window from the configured radio presets.
	 * Null leaves every tile unchecked for a custom span. The visible D suffix
	 * is expanded in each accessible name.
	 */
	import { plural } from '$lib/format';
	import ChoiceTiles from './ChoiceTiles.svelte';

	let {
		days,
		presets,
		busy = false,
		ready = false,
		statusId = null,
		compact = false,
		onChange
	}: {
		days: number | null;
		presets: readonly number[];
		busy?: boolean;
		/** False until a browser has run. The control does nothing before that,
		 * so it says so instead of accepting a click it cannot honour. */
		ready?: boolean;
		statusId?: string | null;
		/** Use a native select on narrow console title bands. */
		compact?: boolean;
		onChange: (days: number) => void;
	} = $props();

	const items = $derived(
		presets.map((preset) => ({
			value: preset,
			shown: `${preset}D`,
			spoken: plural(preset, 'day', 'days')
		}))
	);
</script>

<fieldset
	class="window-control"
	data-window-control
	data-window-compact={compact ? 'true' : undefined}
	data-window-days={days ?? undefined}
	data-window-busy={busy ? 'true' : 'false'}
	aria-busy={busy}
	aria-describedby={statusId ?? undefined}
>
	<legend class="sr-only">Days shown</legend>
	<div class="window-presets"><ChoiceTiles
		name="console-window"
		{items}
		selected={days}
		disabled={!ready}
		tileAttribute="data-window-preset"
		{onChange}
	/></div>
	{#if compact}
		<select class="window-native" aria-label="Days shown" disabled={!ready} value={days ?? ''}
			onchange={(event) => onChange(Number(event.currentTarget.value))} data-window-select>
			{#if days === null}<option value="" disabled>Custom span</option>{/if}
			{#each presets as preset}<option value={preset}>{preset}d UTC</option>{/each}
		</select>
	{/if}
</fieldset>

<style>
	.window-control {
		min-inline-size: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	[data-window-compact='true'] :global(.choice-tiles) {
		flex-wrap: nowrap;
		gap: 0;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-control-radius);
		background: var(--color-surface);
		overflow: hidden;
	}
	[data-window-compact='true'] :global(.choice-tile) {
		min-block-size: 2rem;
		min-inline-size: 2.15rem;
		padding: 0.25rem 0.5rem;
		border: 0;
		border-radius: 0;
		background: transparent;
	}
	[data-window-compact='true'] :global(.choice-tile + .choice-tile) {
		border-inline-start: 1px solid var(--color-rule);
	}
	[data-window-compact='true'] :global(.choice-tile[data-selected='true']) {
		background: var(--console-selected-bg, var(--console-selected));
	}
	.window-native {
		display: none;
		min-block-size: 2.1rem;
		padding-inline: 0.45rem;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-control-radius);
		background: var(--color-surface);
		color: var(--color-text);
		font-size: var(--console-small-size);
	}
	@media (max-width: 639px) {
		[data-window-compact='true'] .window-presets { display: none; }
		.window-native { display: block; }
	}
</style>