<script lang="ts">
	/** Render a strictly vertical inspection hairline and optional Operations green selection band. */
	let {
		x,
		top,
		bottom,
		bandWidth = 0,
		bandLeft,
		bandRight,
		pinned = false,
		layer = 'both',
		attributes,
		bandAttributes
	}: {
		x: number | null | undefined;
		top: number;
		bottom: number;
		/** Column width (px) for the Operations botanical green selection band; 0 draws no band. */
		bandWidth?: number;
		/** Optional horizontal plot bounds clamping the selection band. */
		bandLeft?: number;
		bandRight?: number;
		/** Pinned columns use a fuller green band and accent hairline; hover uses a softer whisper. */
		pinned?: boolean;
		/** Control SVG paint order when a chart places the band behind bars and the hairline above them. */
		layer?: 'both' | 'band' | 'line';
		attributes?: Record<`data-${string}`, string>;
		bandAttributes?: Record<`data-${string}`, string>;
	} = $props();

	const band = $derived.by(() => {
		if (x == null || bandWidth <= 0 || bottom <= top || layer === 'line') return null;
		const half = bandWidth / 2;
		const left = bandLeft === undefined ? x - half : Math.max(bandLeft, x - half);
		const right = bandRight === undefined ? x + half : Math.min(bandRight, x + half);
		const width = right - left;
		return width > 0 ? { x: left, width, height: bottom - top } : null;
	});
</script>

{#if x != null}
	{#if band !== null}
		<path
			class="selection-band"
			class:pinned
			d={`M${band.x},${top}h${band.width}v${band.height}h${-band.width}Z`}
			data-chart-selection-band={pinned ? 'pinned' : 'hover'}
			data-date-series-held={bandAttributes?.['data-date-series-held']}
			data-date-series-column-highlight={bandAttributes?.['data-date-series-column-highlight']}
			data-day-selected={bandAttributes?.['data-day-selected']}
			aria-hidden="true"
			pointer-events="none"
		/>
		{#if pinned}
			<path
				class="selection-sides"
				d={`M${band.x},${top}v${band.height}M${band.x + band.width},${top}v${band.height}`}
				data-chart-selection-sides
				aria-hidden="true"
				pointer-events="none"
			/>
		{/if}
	{/if}
	{#if layer !== 'band'}
		<line
			class="crosshair-line"
			class:pinned={pinned && bandWidth > 0}
			x1={x}
			x2={x}
			y1={top}
			y2={bottom}
			data-chart-crosshair
			data-date-series-guide={attributes?.['data-date-series-guide']}
			data-run-guide={attributes?.['data-run-guide']}
			data-canary-selection={attributes?.['data-canary-selection']}
			data-latency-guide={attributes?.['data-latency-guide']}
			data-run-yield-chart={attributes?.['data-run-yield-chart']}
			data-timing={attributes?.['data-timing']}
			data-histogram={attributes?.['data-histogram']}
			pointer-events="none"
		/>
	{/if}
{/if}

<style>
	.selection-band {
		fill: var(--pin-band-hover-fill, color-mix(in srgb, var(--console-selected) 56%, transparent));
	}
	.selection-band.pinned {
		fill: var(--pin-band-fill, color-mix(in srgb, var(--console-selected) 88%, transparent));
	}
	.selection-sides {
		fill: none;
		stroke: var(--pin-band-side, var(--color-accent));
		stroke-width: 1;
		shape-rendering: crispEdges;
	}
	.crosshair-line {
		stroke: var(--trend-tracker, var(--chart-crosshair, var(--chart-marker)));
		stroke-width: var(--trend-edge, var(--console-chart-axis-width, calc(var(--space-1) / 4)));
		stroke-opacity: 0.85;
		shape-rendering: crispEdges;
	}
	.crosshair-line.pinned {
		stroke: var(--trend-tracker, var(--chart-crosshair, var(--color-accent)));
		stroke-opacity: 0.62;
	}
</style>
