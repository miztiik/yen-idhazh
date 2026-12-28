<script lang="ts">
	/** Render a reusable dismissible pinned-selection chip tinted with Operations green. */
	import Icon from '$lib/icons/Icon.svelte';

	let {
		label,
		onClear,
		ariaLabel = `Unpin ${label}`
	}: {
		label: string;
		onClear: () => void;
		ariaLabel?: string;
	} = $props();
</script>

<button
	type="button"
	class="pin-chip"
	data-pin-chip
	title="Clear pinned date"
	aria-label={ariaLabel}
	onclick={onClear}
>
	<span class="chip-ico" aria-hidden="true"><Icon id="pin" size={13} /></span>
	<span class="chip-label">{label}</span>
	<span class="chip-x" aria-hidden="true"><Icon id="forget" size={11} /></span>
</button>

<style>
	.pin-chip {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		flex: none;
		block-size: 1.35rem;
		padding: 0 0.42rem;
		border: 1px solid var(--pin-band-side, var(--color-accent));
		border-radius: var(--radius-full);
		background: var(--pin-band-fill, var(--color-surface-sunken));
		color: var(--color-text);
		font-family: var(--font-data);
		font-size: var(--console-small-size, var(--text-xs));
		font-weight: 500;
		line-height: 1;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		cursor: pointer;
		transition: background var(--dur-fast, 120ms) var(--ease-standard, ease);
	}
	.pin-chip:hover {
		background: var(--console-selected, var(--color-surface-sunken));
	}
	.pin-chip:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.chip-ico, .chip-x {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		line-height: 0;
	}
	.chip-ico {
		color: var(--pin-band-color, var(--color-accent));
	}
	.chip-x {
		color: var(--color-text-secondary);
		margin-inline-start: 0.05rem;
	}
	.pin-chip:hover .chip-x {
		color: var(--color-text);
	}
	.chip-ico :global(.icon), .chip-x :global(.icon) {
		vertical-align: 0;
	}
</style>
