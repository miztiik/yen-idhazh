<script lang="ts">
	/** Draw measured whiskers and a two-tone percentile body on the shared DateSeries axes. */
	import type { SeriesGeometry } from '$lib/charts/d3/dateSeries';
	import type { ChartToken } from '$lib/charts/theme';
	import type { CandleValues } from './prompt-distributions';

	let { geometry, candles, token }: {
		geometry: SeriesGeometry;
		/** Keyed by slot, because a chart may draw only its newest slots. */
		candles: ReadonlyMap<string, readonly { values: CandleValues; capacity?: number; token?: ChartToken }[]>;
		token: ChartToken;
	} = $props();

	/** A narrower body leaves no fill inside its outline, so it draws solid. */
	const OUTLINED_FROM = 2;
	const tint = (paint: ChartToken) =>
		`color-mix(in srgb, var(${paint}) calc(var(--chart-candle-mix) * 100%), var(--color-surface-raised))`;
	const drawn = $derived(geometry.columns.map((center, column) => {
		const key = geometry.keys?.[column] ?? geometry.dates[column];
		return { key, center, readings: candles.get(key) ?? [] };
	}));
</script>

<g aria-hidden="true">
	{#each drawn as { key, center, readings } (key)}
		{#each readings as { values, capacity, token: paint = token }, index (index)}
			{@const width = Math.min(25, 0.8 * geometry.step / readings.length)}
			{@const x = center + (index - (readings.length - 1) / 2) * width}
			{@const body = width * 0.8}
			{@const outlined = body >= OUTLINED_FROM}
			{@const line = Math.min(1, body / 3)}
			{@const medianLine = outlined ? 1.8 : 1}
			{@const ink = `var(${paint})`}
			{@const y = geometry.axis.scale}
			{@const measured = y(values.low) - y(values.high)}
			{@const visible = measured > 0 ? Math.max(measured, outlined ? line + medianLine + 2 : 1) : 0}
			<g data-percentile-candle>
				{#if capacity !== undefined}
					<path d={`M${x - body / 2} ${y(capacity)}h${body}`} stroke="var(--chart-context-limit)" stroke-width="1.45" stroke-dasharray="3 2" />
				{/if}
				<path d={`M${x} ${y(values.max)}V${y(values.min)}${outlined ? `M${x - body / 4} ${y(values.min)}h${body / 2}M${x - body / 4} ${y(values.max)}h${body / 2}` : ''}`}
					fill="none" stroke={ink} stroke-opacity={outlined ? 1 : 0.55} stroke-width={outlined ? line : 0.6} data-series-thin />
				{#if visible > 0}
					<!-- The outline and median must not cover a thin but nonzero middle half. -->
					<rect x={x - body / 2} y={y(values.high) - (visible - measured) / 2} width={body} height={visible}
						fill={outlined ? tint(paint) : ink} stroke={outlined ? ink : 'none'} stroke-width={line} />
				{/if}
				<path d={`M${x - body / 2} ${y(values.mid)}h${body}`} fill="none"
					stroke={outlined || visible === 0 ? ink : 'var(--color-surface)'} stroke-width={medianLine} data-series-thin />
			</g>
		{/each}
	{/each}
</g>
