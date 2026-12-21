<script lang="ts" generics="Point extends { x: number; y: number; alone?: boolean }">
	/** Draw inspected samples and dots that must speak for themselves. */
	type DotAttributes = Record<`data-${string}`, string | number | boolean | undefined> & {
		role?: 'img';
		'aria-label'?: string;
		class?: string;
		fill?: string;
		stroke?: string;
		'stroke-width'?: number;
	};
	let { points, paint, open = false, active, attributes, compact = false, tier, showRing, keepAtRest = false }: {
		points: readonly Point[];
		paint: string;
		open?: boolean | ((point: Point) => boolean);
		active: (point: Point) => boolean;
		attributes?: (point: Point) => DotAttributes;
		compact?: boolean;
		tier?: (point: Point) => number;
		showRing?: (point: Point) => boolean;
		/** This drawing uses the dot itself to carry a reading or its meaning. */
		keepAtRest?: boolean;
	} = $props();
</script>

{#each points as point}
	{@const inspected = active(point)}
	{#if inspected || point.alone || keepAtRest}
		{@const hollow = typeof open === 'function' ? open(point) : open}
		{@const level = tier?.(point) ?? 0}
		{@const { class: pointClass, ...pointAttributes } = attributes?.(point) ?? {}}
		{#if inspected && (showRing?.(point) ?? true)}
			<circle class="sample ring" class:compact style:--trend-tier={level}
				cx={point.x} cy={point.y} fill="none" stroke="var(--trend-tracker, var(--chart-marker))"
				data-trend-outline pointer-events="none" />
		{/if}
		<circle class={['sample', pointClass]} class:compact class:hollow style:--trend-tier={level}
			cx={point.x} cy={point.y} fill={hollow ? 'none' : paint}
			stroke={hollow ? paint : 'var(--color-surface)'}
			data-trend-dot data-trend-active={inspected ? '' : undefined}
			pointer-events="all" {...pointAttributes} />
	{/if}
{/each}

<style>
	.sample {
		--sample-width: var(--trend-stroke, var(--console-chart-line-width, calc(var(--space-1) / 2)));
		--sample-edge: var(--trend-edge, var(--console-chart-axis-width, calc(var(--sample-width) / 2)));
		--sample-radius: calc(var(--trend-radius, var(--sample-width) * 1.5) + var(--sample-width) * var(--trend-tier) * 1.25);
		r: var(--sample-radius);
		stroke-width: var(--sample-edge);
	}
	.compact { --sample-radius: var(--sample-width); }
	.hollow { stroke-width: var(--trend-edge, calc(var(--sample-width) * 0.75)); }
	.ring {
		r: calc(var(--sample-radius) + var(--sample-width) * 1.25);
		stroke-width: var(--sample-width);
	}
</style>
