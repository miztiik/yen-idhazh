<script lang="ts">
	/** What a Topics panel holds before its data: its shapes at full height, under one sentence. */
	import HorizonBeam from '$lib/components/HorizonBeam.svelte';

	let { shape, height, sentence, loading = false, onRetry = null }: {
		shape: 'cards' | 'bands' | 'rows' | 'squares';
		height: number;
		sentence: string;
		loading?: boolean;
		/** Offered where a read failed. */
		onRetry?: (() => void) | null;
	} = $props();

	// Fixed shares, so the shapes hold their places from one visit to the next.
	const SHARES = [0.62, 0.45, 0.8, 0.55, 0.72, 0.38, 0.66, 0.5];
	const count = $derived(shape === 'cards' ? 3 : shape === 'squares' ? 48 : 5);
</script>

<div class="waiting" style:--height={`${height}px`} data-empty="topic-tree" data-shape={shape}>
	<HorizonBeam active={loading} placement="top" thicknessPx={3} />
	<div class="silhouette" aria-hidden="true">
		{#each { length: count } as _, at (at)}
			<i style:--share={SHARES[at % SHARES.length]}></i>
		{/each}
	</div>
	<div class="words">
		<p>{sentence}</p>
		{#if onRetry}<button type="button" onclick={onRetry}>Try this record again</button>{/if}
	</div>
</div>

<style>
	.waiting { position: relative; block-size: var(--height); overflow: hidden; }
	.silhouette { position: absolute; inset: 0; display: grid; gap: var(--space-3); opacity: 0.35; }
	.silhouette i { display: block; border-radius: var(--radius-md); background: var(--color-rule-strong); }
	[data-shape='cards'] .silhouette { grid-template-columns: repeat(3, minmax(0, 1fr)); }
	[data-shape='bands'] .silhouette, [data-shape='rows'] .silhouette { grid-auto-rows: 1fr; align-content: stretch; }
	[data-shape='bands'] i { inline-size: calc(var(--share) * 100%); block-size: 40%; align-self: center; border-radius: var(--radius-full); }
	[data-shape='rows'] i { inline-size: calc(var(--share) * 100%); }
	[data-shape='squares'] .silhouette { grid-template-columns: repeat(auto-fill, minmax(var(--space-4), var(--space-4))); grid-auto-rows: var(--space-4); align-content: start; }
	.words {
		position: relative;
		display: grid;
		place-content: center;
		justify-items: center;
		gap: var(--space-2);
		block-size: 100%;
		padding-inline: var(--space-4);
		text-align: center;
	}
	p {
		margin: 0;
		max-inline-size: 42ch;
		padding: var(--space-1) var(--space-2);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
	}
	button {
		padding: var(--console-control-padding-block) var(--console-control-padding-inline);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-control-radius);
		background: var(--color-surface);
		color: var(--color-text);
		cursor: pointer;
	}
	@media (max-width: 639px) {
		[data-shape='cards'] .silhouette { grid-template-columns: minmax(0, 1fr); }
	}
</style>
