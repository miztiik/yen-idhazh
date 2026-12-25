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

	/** A narrower body leaves no fill inside its outline, so it draws solid. */
	const OUTLINED_FROM = 2;
</script>

<g aria-hidden="true">
	{#each columns as readings, column (geometry.keys?.[column] ?? geometry.dates[column])}
		{#each readings as { values, capacity, token: paint = token }, index (index)}
			{@const width = Math.min(25, 0.8 * geometry.step / readings.length)}
			{@const x = geometry.columns[column] + (index - (readings.length - 1) / 2) * width}
			{@const body = width * 0.8}
			{@const outlined = body >= OUTLINED_FROM}
			{@const line = Math.min(1, body / 3)}
			{@const ink = `var(${paint})`}
			{@const y = geometry.axis.scale}
			<g data-percentile-candle>
				{#if capacity !== undefined}
					<path d={`M${x - body / 2} ${y(capacity)}h${body}`} stroke="var(--chart-context-limit)" stroke-width="1.45" stroke-dasharray="3 2" />
				{/if}
				<path d={`M${x} ${y(values.max)}V${y(values.min)}${outlined ? `M${x - body / 4} ${y(values.min)}h${body / 2}M${x - body / 4} ${y(values.max)}h${body / 2}` : ''}`}
					fill="none" stroke={ink} stroke-opacity={outlined ? 1 : 0.55} stroke-width={outlined ? line : 0.6} />
				<rect x={x - body / 2} y={y(values.high)} width={body} height={Math.max(1, y(values.low) - y(values.high))}
					fill={outlined ? spreadPaint(paint) : ink} stroke={outlined ? ink : 'none'} stroke-width={line} />
				<path d={`M${x - body / 2} ${y(values.mid)}h${body}`} fill="none"
					stroke={outlined ? ink : 'var(--color-surface)'} stroke-width={outlined ? 1.8 : 1} />
			</g>
		{/each}
	{/each}
</g>
