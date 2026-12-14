<script lang="ts">
	/** Read categorical evidence and optional shard cohorts by day without giving gaps a value axis. */
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import { daySlots } from '$lib/charts/day-slots';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartLabels } from '$lib/charts/label-context';
	import { columnPick, pointerReadout, readoutMarks, readoutOf, type ReadoutInputSeries, type ReadoutLine } from '$lib/charts/readout';
	import { axisLabels, slotCellFor } from '$lib/charts/run-history';
	import { longDate } from '$lib/format';

	type TileState =
		| 'complete' | 'written' | 'partial' | 'reported' | 'checked'
		| 'no-run' | 'unreported' | 'unavailable'
		| 'failed' | 'stopped' | 'deferred' | 'limit' | 'recovered';

	type ShardSegmentState = 'complete' | 'limit' | 'deferred' | 'failed' | 'missing' | 'outside' | 'unavailable';

	let {
		days, lanes, shards = undefined, extraSeries = [], activityNotes,
		name, label, chosen, pinned = null, onPick, onHoverDay = undefined, width, density, maxShare
	}: {
		days: readonly string[];
		lanes: readonly {
			name: string;
			help?: string;
			dividerBelow?: boolean;
			cells: readonly {
				state: TileState;
				text: string;
				draw?: boolean;
				completionSwatch?: string;
			}[];
		}[];
		shards?: {
			name: string;
			help?: string;
			columns: readonly {
				cap: TileState;
				segments: readonly ShardSegmentState[];
			}[];
		};
		extraSeries?: readonly ReadoutInputSeries[];
		activityNotes?: readonly (readonly ReadoutLine[])[];
		name: string;
		label: string;
		chosen: number;
		pinned?: number | null;
		onPick: (column: number) => void;
		onHoverDay?: (day: string | null) => void;
		width: number;
		density: number;
		maxShare: number;
	} = $props();
	const labels = useChartLabels();
	let measured = $state<number | null>(null);
	let pointed = $state<string | null>(null);
	const slots = $derived(daySlots(chartWidth(measured, width), days.length, { left: 0, right: 0 }));
	const square = $derived(slotCellFor(slots.slot));
	const axis = $derived(axisLabels([...days], { density, pitch: slots.slot, labels: labels() }));
	const marks = $derived(readoutMarks(slots.centres));
	const pointedIndex = $derived(pointed === null ? -1 : days.indexOf(pointed));
	const at = $derived(pointedIndex < 0 ? chosen : pointedIndex);
	const totalRows = $derived(lanes.length + (shards === undefined ? 0 : 1));
	const reading = $derived(readoutOf({
		type: 'tileStrip', columns: days.map((date) => `${longDate(date)} UTC`),
		series: [
			...extraSeries,
			...lanes.map(({ name: laneName, cells }) => ({
				label: laneName, swatch: null, swatches: cells.map(({ completionSwatch }) => completionSwatch ?? null),
				values: cells.map(({ text }) => text), format: String
			}))
		],
		events: activityNotes === undefined ? undefined : { lines: activityNotes },
		notMeasured: 'Evidence unavailable', resting: 'last'
	}));

	function selectHover(column: number | null) {
		const next = column === null ? null : days[column] ?? null;
		pointed = next;
		onHoverDay?.(next);
	}
</script>

<div class="tile-grid" class:dense={square === null} style:--date-columns={days.length} style:--lane-count={totalRows}>
	<div class="lanes">
		{#if shards}
			<div class="lane shard-lane-label">
				<span aria-hidden="true">{shards.name}</span>
				{#if shards.help}
					<ChartMethod label={`About ${shards.name}`}>
						{#snippet children()}<p>{shards.help}</p>{/snippet}
					</ChartMethod>
				{/if}
			</div>
		{/if}
		{#each lanes as lane (lane.name)}
			<div class="lane" class:divider-below={lane.dividerBelow}>
				<span aria-hidden="true">{lane.name}</span>
				{#if lane.help}
					<ChartMethod label={`About ${lane.name}`}>
						{#snippet children()}<p>{lane.help}</p>{/snippet}
					</ChartMethod>
				{/if}
			</div>
		{/each}
	</div>
	<div use:observeWidth={(next) => measured = next} class="plot">
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (One stop for the shared day readout.) -->
		<div class="tracks" role="group" aria-label={label} tabindex={square === null ? undefined : 0}
			aria-keyshortcuts={square !== null && days.length > 1 ? 'ArrowLeft ArrowRight Enter' : undefined}
			data-chart-type="tileStrip" data-chart-name={name} data-readout-columns={days.length}
			style:--square-size={square === null ? '100%' : `${Math.min(9, square.cell)}px`}
			use:pointerReadout={{ marks, width: slots.width, selected: at,
				onSelect: selectHover,
				hover: { name, readout: reading } }}
			use:columnPick={{ marks, width: slots.width, showing: at, onPick }}>
			{#if shards}
				<div class="track shard-track" aria-hidden="true">
					{#each shards.columns as col, index (days[index])}
						<div
							class="shard-col"
							class:pinned={pinned === index}
							class:hovered={pointedIndex === index && pinned !== index}
							class:chosen={pinned === null && index === at}
							data-shard-day={days[index]}
						>
							<span class="run-cap" data-cap-state={col.cap}></span>
							<div class="shard-stack" style:--shard-rows={col.segments.length}>
								{#each col.segments as seg, segIdx (segIdx)}
									<span class="shard-seg" data-shard-state={seg}></span>
								{/each}
							</div>
						</div>
					{/each}
				</div>
			{/if}
			{#each lanes as lane, laneIndex (lane.name)}
				<div class="track" class:divider-below={lane.dividerBelow} aria-hidden="true">
					{#each lane.cells as cell, index (days[index])}
						<span
							class="slot"
							class:top-cap={shards === undefined && laneIndex === 0}
							class:pinned={pinned === index}
							class:hovered={pointedIndex === index && pinned !== index}
							class:chosen={pinned === null && index === at}
						>
							{#if cell.draw !== false}
								<span data-tile-state={cell.state} style:--completion-swatch={cell.completionSwatch}>
									{#if cell.state === 'limit'}
										<svg viewBox="0 0 12 12" aria-hidden="true">
											<circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-dasharray="10.8 3.65" transform="rotate(-45 6 6)" />
										</svg>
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
				oninput={(event) => { selectHover(null); onPick(event.currentTarget.valueAsNumber); }} />
		</label>
	{/if}
</div>
<ChartReadout readout={reading} at={at} {name} {maxShare} hint="" touchHint={square !== null} />

<style>
	.tile-grid { container-type: inline-size; display: grid; grid-template-columns: fit-content(35%) minmax(0, 1fr);
		grid-template-rows: repeat(var(--lane-count), minmax(var(--space-5), auto)) auto auto; column-gap: var(--space-2); row-gap: 0; }
	.lanes, .plot, .tracks { display: grid; grid-template-rows: subgrid; }
	.lanes { grid-column: 1; grid-row: 1 / span var(--lane-count); overflow-wrap: anywhere;
		color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.plot { grid-column: 2; grid-row: 1 / -2; container-type: inline-size; }
	.tracks { grid-row: 1 / span var(--lane-count); }
	.lane, .slot { min-block-size: var(--space-5); display: grid; align-items: center; }
	.lane { display: flex; justify-content: flex-end; align-items: center; gap: 2px; white-space: nowrap; }
	.shard-lane-label { min-block-size: 3.25rem; }
	.divider-below { padding-block-end: var(--space-1); border-block-end: 1px solid var(--color-rule); }
	.track, .axis { display: grid; grid-template-columns: repeat(var(--date-columns), minmax(0, 1fr)); }
	.shard-track { min-block-size: 3.25rem; padding-block-end: var(--space-1); border-block-end: 1px solid var(--color-rule); }
	.shard-col {
		display: grid; grid-template-rows: 3px 1fr; gap: 3px;
		padding: 2px 1px; min-inline-size: 0;
	}
	.run-cap { inline-size: 100%; block-size: 3px; border-radius: 1px; }
	.run-cap[data-cap-state='complete'], .run-cap[data-cap-state='written'] { background: var(--operation-written); }
	.run-cap[data-cap-state='partial'] { background: var(--operation-partial); }
	.run-cap[data-cap-state='failed'] { background: var(--operation-failed); }
	.run-cap[data-cap-state='no-run'] { border: 1px solid var(--operation-no-run); }
	.run-cap[data-cap-state='checked'] { border: 1px solid var(--chart-axis); }
	.run-cap[data-cap-state='unavailable'] { background: var(--color-rule-strong); }
	.shard-stack {
		display: grid; grid-template-rows: repeat(var(--shard-rows), minmax(0, 1fr));
		gap: 1px; inline-size: 100%; block-size: 100%;
	}
	.shard-seg { inline-size: 100%; block-size: 100%; border-radius: 1px; box-sizing: border-box; }
	.shard-seg[data-shard-state='complete'] { background: var(--operation-written); }
	.shard-seg[data-shard-state='limit'] {
		background-color: var(--operation-limit);
		background-image: repeating-linear-gradient(0deg, transparent 0 2px, var(--color-surface) 2px 3px);
	}
	.shard-seg[data-shard-state='deferred'] {
		background-color: var(--operation-deferred);
		background-image: repeating-linear-gradient(90deg, transparent 0 2px, var(--color-surface) 2px 3px);
	}
	.shard-seg[data-shard-state='failed'] {
		background-color: var(--operation-failed);
		background-image: repeating-linear-gradient(45deg, transparent 0 2.5px, var(--color-surface) 2.5px 3.8px);
	}
	.shard-seg[data-shard-state='missing'] { border: 1px solid var(--operation-no-run); }
	.shard-seg[data-shard-state='outside'] { border: 1px solid var(--chart-axis); opacity: 0.45; }
	.shard-seg[data-shard-state='unavailable'] {
		border: 1px solid var(--chart-grid);
		background: repeating-linear-gradient(135deg, transparent 0 2px, var(--color-rule-strong) 2px 3px);
	}

	.slot { position: relative; justify-items: center; }
	.slot.chosen, .shard-col.chosen, .slot.hovered, .shard-col.hovered { background: var(--color-surface-sunken); }
	.slot.pinned, .shard-col.pinned {
		background: var(--console-selected-bg, color-mix(in srgb, var(--operation-written) 14%, transparent));
		border-inline: 1px solid color-mix(in srgb, var(--operation-written) 42%, transparent);
	}
	.shard-col.pinned, .slot.top-cap.pinned {
		border-block-start: 2px solid var(--operation-written);
	}

	[data-tile-state] {
		position: relative; inline-size: var(--square-size); block-size: var(--square-size);
		box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center;
	}
	[data-tile-state='complete'], [data-tile-state='written'] { background: var(--operation-written); }
	[data-tile-state='partial'] { background: var(--operation-partial); }
	[data-tile-state='reported'] { background: var(--completion-swatch, var(--chart-measure)); }
	[data-tile-state='checked'] { border: 1px solid var(--chart-axis); }
	[data-tile-state='no-run'] { border: 1.5px solid var(--operation-no-run); }
	[data-tile-state='unreported'] { background: var(--color-rule-strong); block-size: var(--console-chart-line-width); }
	[data-tile-state='unavailable'] {
		border: 1px solid var(--chart-grid);
		background: repeating-linear-gradient(135deg, transparent 0 2px, var(--color-rule-strong) 2px 3px);
	}
	[data-tile-state='failed'] {
		background-color: var(--operation-failed);
		background-image: repeating-linear-gradient(45deg, transparent 0 2px, var(--color-surface) 2px 3px);
	}
	[data-tile-state='deferred'], [data-tile-state='stopped'] {
		background-color: var(--operation-deferred);
		background-image: repeating-linear-gradient(90deg, transparent 0 2px, color-mix(in srgb, var(--color-surface) 35%, transparent) 2px 3px);
		clip-path: polygon(50% 6%, 96% 94%, 4% 94%);
	}
	[data-tile-state='limit'] { color: var(--operation-limit); }
	[data-tile-state='limit'] svg { inline-size: 100%; block-size: 100%; display: block; overflow: visible; }
	[data-tile-state='recovered'] { background: var(--operation-recovered); scale: .76; rotate: 45deg; }
	.dense [data-tile-state] { max-block-size: var(--space-2); }
	.dense [data-tile-state]:not([data-tile-state='unreported']) { block-size: var(--space-2); }
	.dense [data-tile-state]:is([data-tile-state='deferred'], [data-tile-state='stopped'], [data-tile-state='failed'], [data-tile-state='limit'], [data-tile-state='recovered']) {
		inline-size: min(var(--square-size), var(--space-2)); block-size: auto; aspect-ratio: 1;
	}
	.compact-days { grid-column: 1 / -1; display: grid; gap: var(--space-1); color: var(--color-text-secondary); }
	.compact-days input { accent-color: var(--color-accent); }
	.tracks:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
	.axis { color: var(--color-text-secondary); font-size: var(--text-xs); padding-block-start: 2px; }
	.axis span { white-space: nowrap; justify-self: center; }
	.axis .start { justify-self: start; }
	.axis .end { justify-self: end; }
</style>
