<script lang="ts">
	/** Fit a day-and-word-band bubble chart without moving dates to the vertical axis. */
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import { AXIS_LABEL_GAP_PX, labelWidth, MAX_GUTTER_SHARE, observeWidth } from '../frame';
	import { useChartLabels } from '../label-context';
	import { markReadout } from '../readout';
	import { timingDateStrips, type timingBubbles } from './timingBubbles';

	let { drawing, name, label, maxShare }: {
		drawing: NonNullable<ReturnType<typeof timingBubbles>>;
		name: string; label: string; maxShare: number;
	} = $props();
	const legend = {
		faster: 'Faster', typical: 'Typical', slower: 'Slower',
		uncompared: 'Measured, no comparison', missing: 'No reading'
	} as const;
	const entries = Object.entries(legend);
	const chartLabels = useChartLabels();
	let width = $state(0);
	let controlWidth = $state(0);
	let measuredBand = $state(0);
	let picked = $state<number | null>(null);
	const at = $derived(picked ?? drawing.dates.length - 1);
	const measuredLabel = (text: string) => labelWidth(text, chartLabels()) + AXIS_LABEL_GAP_PX;
	const bandWidth = $derived(Math.min(width * MAX_GUTTER_SHARE, Math.ceil(measuredBand)));
	const dayWidth = $derived(Math.max(controlWidth, Math.ceil(Math.max(
		...drawing.dates.map(({ label }) => measuredLabel(label))
	))));
	const strips = $derived(width > 0 && controlWidth > 0 && measuredBand > 0
		? timingDateStrips(drawing.dates.length, Math.floor(width), bandWidth, dayWidth) : []);
</script>

{#snippet symbol(state: string)}
	<span class="symbol {state}" aria-hidden="true"></span>
{/snippet}

<div class="timing-drawing" use:observeWidth={(value) => (width = value)}
	data-readout-records={drawing.records.length}>
	<span class="control-width" aria-hidden="true" use:observeWidth={(value) => (controlWidth = value)}></span>
	<div class="band-measure" aria-hidden="true" use:observeWidth={(value) => (measuredBand = value)}>
		<span>Words</span><span>UTC day</span>
		{#each drawing.rows as row (row.label)}<span>{row.label}</span>{/each}
	</div>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex (One keyboard stop for all chronological strips.) -->
	<div class="timing-plot" role="region" aria-label={label} tabindex="0"
		data-chart-type="timingBubbles" data-chart-name={name}
		use:markReadout={{ count: drawing.records.length, walk: drawing.dates.length, selected: at,
			onSelect: (index) => (picked = index), hover: { name, readout: drawing.records } }}>
		{#each strips as strip (strip[0])}
			<table data-timing-strip aria-label={label}>
				<colgroup><col style:width="{bandWidth}px" /><col span={strip.length} /></colgroup>
				<thead>
					<tr>
						<th scope="col">Words<br />UTC day</th>
						{#each strip as day (day)}
							{@const date = drawing.dates[day]}
							<th scope="col" class:changed={date.settingsChange}>
								<time datetime={date.date}>{date.label}</time>
							</th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each drawing.rows as row (row.label)}
						<tr>
							<th scope="row">{row.label}</th>
							{#each strip as day (day)}
								{@const mark = row.marks[day]}
								<td data-readout-at={mark.index} data-timing-state={mark.state}
									aria-label={legend[mark.state]} aria-current={mark.index === at ? 'true' : undefined}
									class:active={mark.index === at} class:changed={drawing.dates[day].settingsChange}>
									{#if mark.state === 'faster' || mark.state === 'slower'}
										<span class="bubble {mark.state}" aria-hidden="true"
											style:--diameter-share={mark.diameterShare} style:--colour-share={mark.colourShare}>
											{@render symbol(mark.state)}
										</span>
									{:else}
										{@render symbol(mark.state)}
									{/if}
								</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		{/each}
	</div>
	<ul class="legend" aria-label="Bubble key">
		{#each entries as [state, words] (state)}<li>{@render symbol(state)}{words}</li>{/each}
		{#if drawing.dates.some(({ settingsChange }) => settingsChange)}
			<li><span class="settings-key" aria-hidden="true"></span>Settings changed</li>
		{/if}
	</ul>
	<ChartReadout readout={drawing.records[at] ?? null} {name} {maxShare} resting={picked === null}
		hint="Point or tap to read a bubble. Left and Right step by day; Up and Down change the word band." />
</div>

<style>
	.timing-drawing { position: relative; min-inline-size: 0; }
	.control-width {
		position: absolute;
		inline-size: var(--console-control-min-height);
		visibility: hidden;
	}
	.band-measure {
		position: absolute;
		visibility: hidden;
		display: grid;
		inline-size: max-content;
		padding-inline-end: var(--space-2);
		white-space: nowrap;
	}
	.timing-plot:focus-visible { outline: var(--console-chart-line-width) solid var(--color-focus); }
	.timing-plot table {
		inline-size: 100%;
		table-layout: fixed;
		border-collapse: separate;
		border-spacing: 0;
	}
	table + table { border-block-start: 1px solid var(--color-rule); margin-block-start: var(--space-3); }
	.timing-plot :is(th, td) { padding: 0; text-align: center; overflow-wrap: anywhere; }
	.timing-plot th, .band-measure {
		font-family: var(--font-data);
		font-variant-numeric: tabular-nums;
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		font-weight: var(--console-small-weight);
		letter-spacing: var(--console-small-tracking);
		color: var(--color-text-secondary);
	}
	.timing-plot thead th { padding-block: var(--space-1); }
	.timing-plot th:first-child { text-align: start; padding-inline-end: var(--space-1); }
	td { block-size: var(--console-control-min-height); }
	.changed { box-shadow: inset var(--console-chart-axis-width) 0 var(--color-rule); }
	th.changed { border-block-start: var(--console-chart-axis-width) dotted var(--chart-change); }
	td.active { outline: var(--console-chart-line-width) solid var(--color-focus); outline-offset: calc(-1 * var(--console-chart-line-width)); }
	.bubble {
		--bubble-paint: color-mix(in srgb, var(--direction) calc((var(--chart-spread-mix) + (1 - var(--chart-spread-mix)) * var(--colour-share)) * 100%), var(--color-surface));
		display: inline-grid;
		place-items: center;
		vertical-align: middle;
		inline-size: min(100%, max(var(--space-4), calc((var(--console-control-min-height) - 2 * var(--space-1)) * var(--diameter-share))));
		aspect-ratio: 1;
		border-radius: var(--radius-full);
		background: var(--bubble-paint);
		color: var(--color-text);
		color: contrast-color(var(--bubble-paint));
	}
	.bubble.faster { --direction: var(--chart-timing-faster); }
	.bubble.slower { --direction: var(--chart-timing-slower); }
	.symbol, .settings-key { display: inline-block; vertical-align: middle; inline-size: var(--console-small-size); aspect-ratio: 1; }
	.symbol.faster, .symbol.slower {
		background: currentColor;
		clip-path: polygon(50% 17%, 89% 83%, 11% 83%);
	}
	.symbol.faster { rotate: 180deg; }
	.symbol.typical, .symbol.uncompared { border-radius: var(--radius-full); }
	.symbol.typical { inline-size: var(--space-2); background: var(--color-text-tertiary); }
	.symbol.uncompared { border: var(--console-chart-axis-width) solid var(--color-text-secondary); }
	.symbol.missing {
		background: repeating-linear-gradient(135deg, transparent 0 var(--space-1), var(--chart-grid) var(--space-1) var(--space-2));
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-3);
		padding: 0;
		margin-block: var(--space-2) 0;
		list-style: none;
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}
	.legend li { display: inline-flex; align-items: center; gap: var(--space-1); }
	.legend .faster { color: var(--chart-timing-faster); }
	.legend .slower { color: var(--chart-timing-slower); }
	.settings-key { border-block-start: var(--console-chart-axis-width) dotted var(--chart-change); aspect-ratio: auto; }
</style>
