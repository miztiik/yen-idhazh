<script lang="ts">
	/** Shade the area under a measured trend line down to the plot floor. */
	import type { SeriesGeometry } from '$lib/charts/d3/dateSeries';
	import { measuredTrendArea } from '$lib/charts/measured-trend';
	import type { ChartToken } from '$lib/charts/theme';

	let { geometry, values, token }: { geometry: SeriesGeometry; values: readonly (number | null)[]; token: ChartToken } = $props();
	const path = $derived(measuredTrendArea(values.map((value, index) => value === null ? null
		: { x: geometry.columns[index], y: geometry.axis.scale(value) }), geometry.frame.bottom));
</script>

<path d={path} fill="var({token})" />

<style>
	path { fill-opacity: var(--chart-wash-opacity); }
</style>
