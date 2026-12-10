<script lang="ts">
	/** Choose the shared console window from a neutral StoneGroove sliding capsule.
	 * Null leaves every preset unchecked for a custom span. The visible D suffix
	 * is expanded in each accessible name.
	 */
	import { plural } from '$lib/format';
	import SlidingGroove from './SlidingGroove.svelte';

	let {
		days,
		presets,
		busy = false,
		ready = false,
		statusId = null,
		compact = false,
		fullWidth = false,
		size = 'compact',
		inputName = 'console-window',
		onChange
	}: {
		days: number | null;
		presets: readonly number[];
		busy?: boolean;
		/** False until a browser has run. The control does nothing before that,
		 * so it says so instead of accepting a click it cannot honour. */
		ready?: boolean;
		statusId?: string | null;
		/** Compact styling when rendered in the console header or mobile popover. */
		compact?: boolean;
		fullWidth?: boolean;
		size?: 'compact' | 'comfortable';
		inputName?: string;
		onChange: (days: number) => void;
	} = $props();

	const options = $derived(
		presets.map((preset) => ({
			value: preset,
			label: `${preset}D`,
			accessibleLabel: plural(preset, 'day', 'days'),
			windowPreset: preset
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
	<SlidingGroove
		{options}
		value={days}
		name={inputName}
		disabled={!ready}
		{fullWidth}
		{size}
		mono
		{onChange}
	/>
</fieldset>

<style>
	.window-control {
		min-inline-size: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}

	.window-control[data-window-compact='true'] {
		inline-size: auto;
	}
</style>