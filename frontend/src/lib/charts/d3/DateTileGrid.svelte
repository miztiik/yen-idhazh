<script lang="ts">
	/** Read categorical evidence by day without giving gaps a value axis. */
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import { daySlots } from '$lib/charts/day-slots';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartLabels } from '$lib/charts/label-context';
	import { columnPick, pointerReadout, readoutMarks, readoutOf, type ReadoutLine } from '$lib/charts/readout';
	import { axisLabels, slotCellFor } from '$lib/charts/run-history';
	import { longDate } from '$lib/format';

	let { days, lanes, activityNotes, name, label, chosen, onPick, width, density, maxShare }: {
		days: readonly string[];
		lanes: readonly { name: string; help?: string; cells: readonly {
			state: 'written' | 'reported' | 'checked' | 'unreported' | 'unavailable' | 'failed' | 'stopped' | 'deferred' | 'limit' | 'recovered';
			text: string; draw?: boolean; completionSwatch?: string;
		}[] }[];
		activityNotes?: readonly (readonly ReadoutLine[])[];
		name: string;
		label: string;
		chosen: number;
		onPick: (column: number) => void;
		width: number;
		density: number;
		maxShare: number;
	} = $props();
	const id = $props.id();
	const labels = useChartLabels();
	let measured = $state<number | null>(null);
	let pointed = $state<string | null>(null);
	const slots = $derived(daySlots(chartWidth(measured, width), days.length, { left: 0, right: 0 }));
	const square = $derived(slotCellFor(slots.slot));
	const axis = $derived(axisLabels([...days], { density, pitch: slots.slot, labels: labels() }));
	const marks = $derived(readoutMarks(slots.centres));
	const pointedIndex = $derived(pointed === null ? -1 : days.indexOf(pointed));
	const at = $derived(pointedIndex < 0 ? chosen : pointedIndex);
	const reading = $derived(readoutOf({
		type: 'tileStrip', columns: days.map((date) => `${longDate(date)} UTC`),
		series: lanes.map(({ name, cells }) => ({
			label: name, swatch: null, swatches: cells.map(({ completionSwatch }) => completionSwatch ?? null),
			values: cells.map(({ text }) => text), format: String
		})),
		events: activityNotes === undefined ? undefined : { lines: activityNotes },
		notMeasured: 'Evidence unavailable', resting: 'last'
	}));
</script>

<div class="tile-grid" class:dense={square === null} style:--date-columns={days.length} style:--lane-count={lanes.length}>
	<div class="lanes">
		{#each lanes as lane (lane.name)}
			<div class="lane">
				<span aria-hidden="true">{lane.name}</span>
				{#if lane.help}
					<details class="lane-help" name={`${id}-lane-help`}>
						<summary aria-label={`About ${lane.name}`}>
							<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
								<circle cx="8" cy="8" r="7" />
								<path d="M8 7v5m0-8v1" />
							</svg>
						</summary>
						<p>{lane.help}</p>
					</details>
				{/if}
			</div>
		{/each}
	</div>
	<div use:observeWidth={(next) => measured = next} class="plot">
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (One stop for the shared day readout.) -->
		<div class="tracks" role="group" aria-label={label} tabindex={square === null ? undefined : 0}
			aria-keyshortcuts={square !== null && days.length > 1 ? 'ArrowLeft ArrowRight Enter' : undefined}
			data-chart-type="tileStrip" data-chart-name={name} data-readout-columns={days.length}
			style:--square-size={square === null ? '100%' : `${square.cell}px`}
			use:pointerReadout={{ marks, width: slots.width, selected: at,
				onSelect: (column) => pointed = column === null ? null : days[column] ?? null,
				hover: { name, readout: reading } }}
			use:columnPick={{ marks, width: slots.width, showing: at, onPick }}>
			{#each lanes as lane (lane.name)}
				<div class="track" aria-hidden="true">
					{#each lane.cells as cell, index (days[index])}
						<span class="slot" class:chosen={index === at}>
							{#if cell.draw !== false}
								<span data-tile-state={cell.state} style:--completion-swatch={cell.completionSwatch}>
									{#if cell.state === 'written'}<span class="check"></span>
									{/if}
								</span>
							{/if}
						</span>
					{/each}
				</div>
			{/each}
		</div>
		<div class="axis" aria-hidden="true">
			{#each axis as tick (tick.column)}
				<span class={tick.align} style:grid-column={tick.column}>{tick.text}</span>
			{/each}
		</div>
	</div>
	{#if square === null && days.length > 1}
		<label class="compact-days">Inspect UTC day
			<input type="range" min="0" max={days.length - 1} step="1" value={chosen}
				aria-valuetext={days[chosen] ? longDate(days[chosen]) : undefined}
				oninput={(event) => { pointed = null; onPick(event.currentTarget.valueAsNumber); }} />
		</label>
	{/if}
</div>
<ChartReadout readout={reading} at={at} {name} {maxShare} hint="" touchHint={square !== null} />

<style>
	.tile-grid { container-type: inline-size; display: grid; grid-template-columns: fit-content(35%) minmax(0, 1fr);
		grid-template-rows: repeat(var(--lane-count), minmax(var(--space-5), auto)) auto auto; column-gap: var(--space-2); }
	.lanes, .plot, .tracks { display: grid; grid-template-rows: subgrid; }
	.lanes { grid-column: 1; grid-row: 1 / span var(--lane-count); overflow-wrap: anywhere;
		color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.plot { grid-column: 2; grid-row: 1 / -2; container-type: inline-size; }
	.tracks { grid-row: 1 / span var(--lane-count); }
	.lane, .slot { min-block-size: var(--space-5); display: grid; align-items: center; }
	.lane { position: relative; display: flex; }
	.lane-help { flex: none; }
	.lane-help summary {
		display: grid; place-items: center; list-style: none; cursor: pointer; color: var(--color-text);
		inline-size: var(--space-5); block-size: var(--space-5); border-radius: var(--console-control-radius);
	}
	.lane-help summary::-webkit-details-marker { display: none; }
	.lane-help summary:focus-visible { outline: var(--console-chart-line-width) solid var(--color-focus); }
	.lane-help svg { inline-size: var(--space-3); block-size: var(--space-3); }
	.lane-help p {
		position: absolute; z-index: 1; inset-block-start: 0; inset-inline-start: 100%; margin: 0;
		inline-size: max-content; max-inline-size: min(var(--console-rail-width), calc(65cqi - var(--space-2)));
		padding: var(--space-2) var(--space-3); border: 1px solid var(--color-rule);
		border-radius: var(--console-control-radius); background: var(--color-surface-raised);
		color: var(--color-text); box-shadow: var(--shadow-sm);
	}
	.track, .axis { display: grid; grid-template-columns: repeat(var(--date-columns), minmax(0, 1fr)); }
	.slot { position: relative; justify-items: center; }
	.slot.chosen { background: var(--color-surface-sunken); }
	[data-tile-state] { position: relative; inline-size: var(--square-size); block-size: var(--square-size); box-sizing: border-box; }
	[data-tile-state='written'] { background: var(--operation-written); color: var(--color-surface); }
	[data-tile-state='reported'] { background: var(--completion-swatch, var(--chart-measure)); }
	[data-tile-state='checked'] { border: 1px solid var(--chart-axis); }
	[data-tile-state='unreported'] { background: var(--color-rule-strong); block-size: var(--console-chart-line-width); }
	[data-tile-state='unavailable'] {
		border: 1px solid var(--chart-grid);
		background: repeating-linear-gradient(135deg, transparent 0 2px, var(--color-rule-strong) 2px 3px);
	}
	[data-tile-state='failed'] { background: var(--operation-failed); }
	[data-tile-state='deferred'], [data-tile-state='stopped'] { background: var(--operation-deferred); clip-path: polygon(50% 0, 100% 100%, 0 100%); }
	[data-tile-state='limit'] { border: 1px solid var(--chart-axis); border-radius: var(--radius-full); }
	[data-tile-state='recovered'] { background: var(--operation-recovered); scale: .65; rotate: 45deg; }
	.dense [data-tile-state] { max-block-size: var(--space-2); }
	.dense [data-tile-state]:not([data-tile-state='unreported']) { block-size: var(--space-2); }
	.dense [data-tile-state]:is([data-tile-state='deferred'], [data-tile-state='stopped'], [data-tile-state='failed'], [data-tile-state='limit'], [data-tile-state='recovered']) {
		inline-size: min(var(--square-size), var(--space-2)); block-size: auto; aspect-ratio: 1;
	}
	.dense .check { display: none; }
	.check { position: absolute; inset: 20%; }
	.check { border: solid currentColor; border-width: 0 1px 1px 0; transform: rotate(40deg) scaleX(.55); }
	.compact-days { grid-column: 1 / -1; display: grid; gap: var(--space-1); color: var(--color-text-secondary); }
	.compact-days input { accent-color: var(--color-accent); }
	.tracks:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
	.axis { color: var(--color-text-secondary); font-size: var(--text-xs); }
	.axis span { white-space: nowrap; justify-self: center; }
	.axis .start { justify-self: start; }
	.axis .end { justify-self: end; }
</style>
