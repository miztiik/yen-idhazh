<script lang="ts">
	/** Show the same Operations outcome paint in panel headlines and keys. */
	import type { StatusBlockStyle } from '$lib/charts/d3/status-block-style';

	let { paint, headline = false }: { paint: StatusBlockStyle; headline?: boolean } = $props();
</script>

<i aria-hidden="true" class:headline data-pattern={paint.pattern} style:--outcome-fill={paint.fill}></i>

<style>
	i {
		box-sizing: border-box;
		inline-size: var(--space-2);
		block-size: var(--space-2);
		background: var(--outcome-fill);
	}
	.headline {
		inline-size: var(--space-3);
		block-size: var(--space-3);
	}
	[data-pattern='outline'] {
		background: transparent;
		border: 1px solid var(--outcome-fill);
	}
	[data-pattern='dot'] {
		background: radial-gradient(circle, var(--outcome-fill) 0 1.5px, transparent 2px);
		border: 1px solid var(--outcome-fill);
	}
	[data-pattern='stripe-vertical'] {
		background-image: repeating-linear-gradient(90deg, transparent 0 2px, var(--color-surface) 2px 3px);
	}
	[data-pattern='stripe-diagonal'] {
		background-image: repeating-linear-gradient(45deg, transparent 0 3px, var(--color-surface) 3px 4px);
	}
</style>
