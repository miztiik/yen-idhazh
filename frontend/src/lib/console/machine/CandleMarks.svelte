<script lang="ts">
	/** Draw only measured whiskers and a filled percentile body on the shared DateSeries axes. */
	import type { SeriesGeometry } from '$lib/charts/d3/dateSeries';
	import { spreadPaint } from '$lib/charts/d3/spread-paint';
	import type { ChartToken } from '$lib/charts/theme';
	import type { CandleValues } from './prompt-distributions';

	let { geometry, columns, token }: {
		geometry: SeriesGeometry;
		columns: readonly (readonly { values: CandleValues; capacity?: number; token?: ChartToken }[])[];
		token: ChartToken;
	} = $props();
</script>

<g aria-hidden="true">
	{#each columns as readings, column (geometry.keys?.[column] ?? geometry.dates[column])}
		{#each readings as { values, capacity, token: paint = token }, index (index)}
			{@const width = Math.min(20, 0.8 * geometry.bandwidth / readings.length)}
			{@const x = geometry.columns[column] + (index - (readings.length - 1) / 2) * width}
			{@const body = width * 0.8}
			{@const ink = `var(${paint})`}
			{@const y = geometry.axis.scale}
			<g data-percentile-candle>
				{#if capacity !== undefined}
					<path d={`M${x - body / 2} ${y(capacity)}h${body}`} stroke="var(--chart-context-limit)" stroke-dasharray="2 2" />
				{/if}
				<path d={`M${x} ${y(values.max)}V${y(values.min)}M${x - body / 4} ${y(values.min)}h${body / 2}M${x - body / 4} ${y(values.max)}h${body / 2}`}
					fill="none" stroke={ink} />
				<rect x={x - body / 2} y={y(values.high)} width={body} height={Math.max(1, y(values.low) - y(values.high))}
					fill={spreadPaint(paint)} stroke={ink} />
				<path d={`M${x - body / 2} ${y(values.mid)}h${body}`} fill="none" stroke={ink} />
			</g>
		{/each}
	{/each}
</g>
