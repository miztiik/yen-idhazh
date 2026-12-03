<script lang="ts">
	/** Which column owns the visible inspection guide? */
	let { x, top, bottom, attributes }: {
		x: number | null | undefined;
		top: number;
		bottom: number;
		attributes?: Record<`data-${string}`, string>;
	} = $props();
</script>

{#if x != null}
	<line x1={x} x2={x} y1={top} y2={bottom} stroke="var(--trend-tracker, var(--chart-marker))"
		data-chart-crosshair pointer-events="none" {...attributes} />
{/if}

<style>
	line { stroke-width: var(--trend-edge, var(--console-chart-axis-width, calc(var(--space-1) / 4))); }
</style>
