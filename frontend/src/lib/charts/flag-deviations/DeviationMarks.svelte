<script lang="ts">
	/** Draw a triangle beside each plotted reading its baseline flags. */
	import type { SeriesGeometry } from '$lib/charts/d3/dateSeries';
	import type { MovementPolarity } from '$lib/charts/theme';
	import { deviationMarkPath, deviationPaint } from '$lib/charts/flag-deviations/draw-mark';
	import type { Baseline } from '$lib/charts/flag-deviations/find-deviations';

	let { geometry, values, baselines, polarity }: {
		geometry: SeriesGeometry;
		values: readonly (number | null)[];
		baselines: readonly (Baseline | null)[];
		/** Which way is good for this measure; attention colours without one. */
		polarity?: MovementPolarity;
	} = $props();
</script>

{#each baselines as found, index (index)}
	{@const value = values[index]}
	{#if found?.side && value !== null}
		<path fill={deviationPaint(found.side, polarity)} data-deviation={found.side}
			d={deviationMarkPath(geometry.columns[index], geometry.axis.scale(value), found.side,
				geometry.frame.top, geometry.frame.bottom)} />
	{/if}
{/each}

<style>
	path { stroke: var(--color-surface); stroke-width: 1.3; stroke-linejoin: round; }
</style>
