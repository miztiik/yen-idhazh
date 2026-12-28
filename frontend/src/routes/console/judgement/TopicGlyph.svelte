<script lang="ts">
	/** A verdict's mark, so a status never rests on colour alone. */
	let { kind, label }: { kind: 'good' | 'bad' | 'hollow' | 'none'; label: string } = $props();
</script>

<svg class="glyph {kind}" viewBox="0 0 12 12" width="12" height="12" role="img" aria-label={label}>
	{#if kind === 'good'}
		<path d="M2.5 6.5l2.5 2.5 4.5-5.5" />
	{:else if kind === 'bad'}
		<path d="M3 3l6 6M9 3l-6 6" />
	{:else if kind === 'hollow'}
		<circle cx="6" cy="6" r="3.5" />
	{:else}
		<path d="M3 6h6" />
	{/if}
</svg>

<style>
	.glyph {
		display: inline-block;
		flex: none;
		fill: none;
		stroke-width: 2;
		stroke-linecap: round;
		stroke-linejoin: round;
		vertical-align: middle;
	}
	.good { stroke: var(--fill-high); }
	.bad { stroke: var(--fill-low); }
	.hollow, .none { stroke: var(--color-text-tertiary); stroke-width: 1.5; }
</style>
