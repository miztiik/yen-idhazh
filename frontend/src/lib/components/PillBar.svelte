<script lang="ts">
	/** One rounded bar showing a share of a fixed scale, with its label and figure beside it. */
	let { share, color }: { share: number; color: string } = $props();
	const width = $derived(Math.min(100, Math.max(0, share * 100)));
</script>

<span class="pill-bar" aria-hidden="true"><span class="fill" style:inline-size={`${width}%`} style:background={color}></span></span>

<style>
	.pill-bar {
		display: block;
		inline-size: 100%;
		block-size: 0.65rem;
		overflow: hidden;
		border-radius: var(--radius-full);
		background: var(--color-surface-sunken);
	}
	.fill { display: block; block-size: 100%; border-radius: var(--radius-full); }
</style>
