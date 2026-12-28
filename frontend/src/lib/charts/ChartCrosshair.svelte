<script lang="ts">
	/** Draw the inspection guide and the marks that identify an explicitly held column. */
	import { PIN_CAP_DIAMETER, PIN_CAP_CLEARANCE } from '$lib/charts/pin-layout';
	import Icon from '$lib/icons/Icon.svelte';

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
		/** True only for an explicitly held selection, not the resting reading. */
		pinned?: boolean;
		/** Paint the fill behind the marks, then the guide or just the pin edges and cap above them. */
		layer?: 'both' | 'band' | 'line' | 'pin';
		attributes?: Record<`data-${string}`, string>;
		bandAttributes?: Record<`data-${string}`, string>;
	} = $props();

	const band = $derived.by(() => {
		if (x == null || bandWidth <= 0 || bottom <= top) return null;
		const half = bandWidth / 2;
		const left = bandLeft === undefined ? x - half : Math.max(bandLeft, x - half);
		const right = bandRight === undefined ? x + half : Math.min(bandRight, x + half);
		const width = right - left;
		return width > 0 ? { x: left, width, height: bottom - top } : null;
	});
</script>

{#if x != null}
	{#if band !== null && (layer === 'both' || layer === 'band')}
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
	{/if}
	{#if layer === 'both' || layer === 'line'}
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
	{#if band !== null && pinned && layer !== 'band'}
		{@const diameter = Math.min(PIN_CAP_DIAMETER, (bandRight ?? Infinity) - (bandLeft ?? 0))}
		{@const radius = diameter / 2}
		{@const capLeft = Math.max(bandLeft ?? 0, Math.min(band.x + band.width / 2 - radius, (bandRight ?? Infinity) - diameter))}
		{@const capTop = top - diameter - PIN_CAP_CLEARANCE}
		{@const glyphSize = Math.max(0, diameter / Math.SQRT2 - __ICON_STROKE_PX__)}
		{@const glyphInset = (diameter - glyphSize) / 2}
		<path
			class="selection-sides"
			d={`M${band.x},${top}v${band.height}M${band.x + band.width},${top}v${band.height}`}
			data-chart-selection-sides
			aria-hidden="true"
			pointer-events="none"
		/>
		<g class="selection-cap" transform={`translate(${capLeft} ${capTop})`}
			data-chart-selection-cap aria-hidden="true" pointer-events="none">
			<circle class="cap-ground" cx={radius} cy={radius} r={radius} />
			<circle class="cap-face" cx={radius} cy={radius} r={radius} />
			{#if glyphSize > 0}
				<g transform={`translate(${glyphInset} ${glyphInset})`}><Icon id="pin" size={glyphSize} /></g>
			{/if}
		</g>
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
		stroke-width: var(--console-chart-axis-width);
		shape-rendering: crispEdges;
	}
	.selection-cap {
		color: var(--pin-band-color, var(--color-accent));
	}
	.cap-ground {
		fill: var(--color-surface);
	}
	.cap-face {
		fill: var(--pin-band-fill, var(--color-surface-sunken));
		stroke: var(--pin-band-side, var(--color-accent));
		stroke-width: var(--console-chart-axis-width);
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
