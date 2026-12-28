<script lang="ts">
	/** Read categorical evidence by day without giving gaps a value axis. */
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import OutcomeSwatch from '$lib/console/operations/OutcomeSwatch.svelte';
	import ChartCrosshair from '$lib/charts/ChartCrosshair.svelte';
	import { CHART_PIN_TOP } from '$lib/charts/pin-layout';
	import { daySlots } from '$lib/charts/day-slots';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartLabels } from '$lib/charts/label-context';
	import { columnPick, factsOf, pointerReadout, readoutMarks, readoutOf, type ReadoutInputSeries, type ReadoutLine } from '$lib/charts/readout';
	import { axisLabels, slotCellFor } from '$lib/charts/run-history';
	import { longDate } from '$lib/format';
	import { ruleEvents, type ModelRule } from './model-rule';
	import type { StatusBlockStyle } from './status-block-style';

	type TileState =
		| 'complete' | 'written' | 'partial' | 'reported' | 'checked'
		| 'no-run' | 'unreported' | 'unavailable'
		| 'failed' | 'stopped' | 'deferred' | 'limit' | 'recovered';

	let {
		days, lanes, extraSeries = [], activityNotes,
		name, label, chosen, pinned = null, onPick, onHoverDay = undefined, width, density, maxShare,
		columnLabel = (date: string) => `${longDate(date)} UTC`,
		showReadout = true, cellHover = false,
		onClear,
		rowNotes,
		rule = undefined
	}: {
		days: readonly string[];
		lanes: readonly {
			name: string;
			help?: string;
			/** True where the name itself opens the help, rather than a mark beside it. */
			helpOnName?: boolean;
			dividerBelow?: boolean;
			/** False keeps the row's text out of the readout. */
			inReadout?: boolean;
			cells: readonly {
				state?: TileState;
				/** Several readings on one day, most telling first; only as many as fit one line are drawn. */
				marks?: readonly StatusBlockStyle[];
				/** A count printed in place of a tile. */
				figure?: { text: string; alarm: boolean };
				text: string;
				draw?: boolean;
				completionSwatch?: string;
			}[];
		}[];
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
		/** How the readout names a day. */
		columnLabel?: (date: string) => string;
		/** False when the caller already prints the selected day's key. */
		showReadout?: boolean;
		/** Inspect only the lane under the pointer; day navigation still reads by column. */
		cellHover?: boolean;
		onClear?: () => void;
		/** Fixed row values aligned after the time grid, such as a saved UTC deadline. */
		rowNotes?: readonly string[];
		/** Dated setting changes, drawn as dotted edges and named in the readout. */
		rule?: ModelRule;
	} = $props();
	const labels = useChartLabels();
	let measured = $state<number | null>(null);
	let pointed = $state<string | null>(null);
	let tracksHeight = $state(0);
	const slots = $derived(daySlots(chartWidth(measured, width), days.length, { left: 0, right: 0 }));
	const square = $derived(slotCellFor(slots.slot));
	// Squares that fit one line of a day, each the swatch and its gap; a lane never grows taller.
	const marksShown = $derived(square === null ? 1 : Math.max(1, Math.floor((slots.slot - 2) / 9)));
	const axis = $derived(axisLabels([...days], { density, pitch: slots.slot, labels: labels() }));
	const marks = $derived(readoutMarks(slots.centres));
	const pointedIndex = $derived(pointed === null ? -1 : days.indexOf(pointed));
	const at = $derived(pointedIndex < 0 ? chosen : pointedIndex);
	const ruled = $derived(rule === undefined ? null : ruleEvents(rule, days).lines);
	// The change line sits on the left edge of the first day the new setting ran.
	const changedOn = $derived(new Map(rule === undefined || 'declined' in rule ? []
		: rule.changes.map((change) => [change.date, change.kind] as const)));
	const reading = $derived(readoutOf({
		type: 'tileStrip', columns: days.map(columnLabel),
		series: [
			...extraSeries,
			...lanes.filter((lane) => lane.inReadout !== false).map(({ name: laneName, cells }) => ({
				label: laneName, swatch: null, swatches: cells.map(({ completionSwatch }) => completionSwatch ?? null),
				values: cells.map(({ text }) => text), format: String
			}))
		],
		events: activityNotes === undefined && ruled === null ? undefined
			: { lines: days.map((_, at) => [...ruled?.[at] ?? [], ...activityNotes?.[at] ?? []]) },
		notMeasured: 'Evidence unavailable', resting: 'last'
	}));
	const byMark = $derived(cellHover ? new Map(lanes.map(({ name, cells }, lane) => [String(lane),
		cells.map(({ text, completionSwatch }, column) => factsOf(`${name} / ${columnLabel(days[column]!)}`,
			[{ label: 'Status', value: text, swatch: completionSwatch }], 'Evidence unavailable'))
	])) : undefined);

	function selectHover(column: number | null) {
		const next = column === null ? null : days[column] ?? null;
		pointed = next;
		onHoverDay?.(next);
	}
	function clearHover(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;
		selectHover(null);
		onClear?.();
	}
</script>

<div class="tile-grid" class:dense={square === null} class:with-notes={rowNotes !== undefined} class:cell-hover={cellHover}
	style:--date-columns={days.length} style:--lane-count={lanes.length}>
	<div class="lanes">
		{#each lanes as lane (lane.name)}
			<div class="lane" class:divider-below={lane.dividerBelow}>
				{#if lane.help && lane.helpOnName}
					<ChartMethod label={`About ${lane.name}`} text={lane.name}>
						{#snippet children()}<p>{lane.help}</p>{/snippet}
					</ChartMethod>
				{:else}
					<span aria-hidden="true">{lane.name}</span>
					{#if lane.help}
						<ChartMethod label={`About ${lane.name}`}>
							{#snippet children()}<p>{lane.help}</p>{/snippet}
						</ChartMethod>
					{/if}
				{/if}
			</div>
		{/each}
	</div>
	<div use:observeWidth={(next) => measured = next} class="plot">
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (One stop for the shared day readout.) -->
		<div class="tracks" role="group" aria-label={label} tabindex="0" bind:clientHeight={tracksHeight}
			aria-keyshortcuts="ArrowLeft ArrowRight Enter Escape" onkeydowncapture={clearHover}
			data-chart-type="tileStrip" data-chart-name={name} data-readout-columns={days.length}
			style:--square-size={square === null ? '100%' : `${Math.min(9, square.cell)}px`}
			use:pointerReadout={{ marks, width: slots.width, selected: at,
				onSelect: selectHover,
				hover: { name, readout: reading, byMark, footnote: showReadout } }}
			use:columnPick={{ marks, width: slots.width, showing: at, onPick }}>
			{#if pinned !== null && tracksHeight > 0}
				<svg class="grid-pin" width={slots.width} height={tracksHeight + CHART_PIN_TOP.top}
					style:--pin-top={`${CHART_PIN_TOP.top}px`} aria-hidden="true">
					<ChartCrosshair x={slots.centres[pinned]} top={CHART_PIN_TOP.top} bottom={tracksHeight + CHART_PIN_TOP.top}
						bandWidth={slots.slot} bandLeft={0} bandRight={slots.width} pinned layer="pin" />
				</svg>
			{/if}
			{#each lanes as lane, laneIndex (lane.name)}
				<div class="track" class:divider-below={lane.dividerBelow} aria-hidden="true">
					{#each lane.cells as cell, index (days[index])}
						<span
							class="slot"
							data-readout-key={cellHover ? String(laneIndex) : undefined}
							class:change-settings={changedOn.get(days[index]!) === 'settings'}
							class:change-checker={changedOn.get(days[index]!) === 'checker'}
							class:pinned={pinned === index}
							class:hovered={!cellHover && pointedIndex === index && pinned !== index}
							class:chosen={pinned === null && index === at && (!cellHover || pointed === null)}
						>
							{#if cell.draw !== false}
								{#if cell.figure}
									<small class="figure" class:alarm={cell.figure.alarm}>{cell.figure.text}</small>
								{:else if cell.marks}
									<span class="marks">
										{#each cell.marks.slice(0, marksShown) as mark, at (at)}
											<OutcomeSwatch paint={mark} />
										{/each}
									</span>
								{:else}
									<span data-tile-state={cell.state} style:--completion-swatch={cell.completionSwatch}>
										{#if cell.state === 'limit'}
											<svg viewBox="0 0 12 12" aria-hidden="true">
												<rect x="0.8" y="0.8" width="10.4" height="10.4" rx="1.4" fill="none" stroke="var(--chart-axis)" stroke-width="1.3" />
												<circle cx="6" cy="6" r="2.35" fill="var(--operation-failed)" />
											</svg>
										{/if}
									</span>
								{/if}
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
	{#if rowNotes}
		<div class="row-notes">
			{#each lanes as lane, index (lane.name)}
				<span aria-label={`${lane.name}: ${rowNotes[index] ?? 'Not recorded'}`}>{rowNotes[index] ?? 'Not recorded'}</span>
			{/each}
		</div>
	{/if}
	{#if square === null && days.length > 1}
		<label class="compact-days">Inspect UTC day
			<input type="range" min="0" max={days.length - 1} step="1" value={chosen}
				aria-valuetext={days[chosen] ? longDate(days[chosen]) : undefined}
				oninput={(event) => { selectHover(null); onPick(event.currentTarget.valueAsNumber); }} />
		</label>
	{/if}
</div>
{#if showReadout}<ChartReadout readout={reading} at={at} {name} {maxShare} hint="" touchHint={square !== null} />{/if}

<style>
	.tile-grid { container-type: inline-size; display: grid; grid-template-columns: fit-content(35%) minmax(0, 1fr);
		grid-template-rows: repeat(var(--lane-count), minmax(var(--space-5), auto)) auto auto; column-gap: var(--space-2); row-gap: 0; }
	.tile-grid.with-notes { grid-template-columns: fit-content(35%) minmax(0, 1fr) max-content; }
	.lanes, .plot, .tracks { display: grid; grid-template-rows: subgrid; }
	.lanes { grid-column: 1; grid-row: 1 / span var(--lane-count); overflow-wrap: anywhere;
		color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.plot { grid-column: 2; grid-row: 1 / -2; min-inline-size: 0; }
	.tracks { position: relative; grid-row: 1 / span var(--lane-count); cursor: crosshair; }
	.grid-pin { position: absolute; inset: calc(-1 * var(--pin-top)) auto auto 0; z-index: 1; overflow: visible; pointer-events: none; }
	.lane, .slot { min-block-size: var(--space-5); display: grid; align-items: center; }
	.lane { display: flex; justify-content: flex-end; align-items: center; gap: 3px; white-space: nowrap; }
	.with-notes .lane { white-space: normal; }
	.row-notes { grid-column: 3; grid-row: 1 / span var(--lane-count); display: grid; grid-template-rows: subgrid;
		align-items: center; text-align: end; font-size: var(--console-small-size); color: var(--color-text-secondary); }
	.divider-below { padding-block-end: var(--space-1); border-block-end: 1px solid var(--color-rule); }
	.track, .axis { display: grid; grid-template-columns: repeat(var(--date-columns), minmax(0, 1fr)); }

	.slot { position: relative; justify-items: center; }
	.slot.change-settings { border-inline-start: 1px dashed var(--color-text-tertiary); }
	.slot.change-checker { border-inline-start: 1px dotted var(--color-text-tertiary); }
	.marks { display: flex; justify-content: center; gap: 1px; }
	.figure { font-size: var(--text-xs); font-variant-numeric: tabular-nums; color: var(--color-text-secondary); }
	.figure.alarm { color: var(--operation-failed); font-weight: 700; }
	.slot.chosen, .slot.hovered { background: var(--pin-band-hover-fill, var(--color-surface-sunken)); }
	.cell-hover .slot:hover { background: var(--pin-band-hover-fill, var(--color-surface-sunken)); }
	.slot.pinned {
		background: var(--pin-band-fill, var(--console-selected-bg));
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
		background-image: repeating-linear-gradient(45deg, transparent 0 3px, var(--color-surface) 3px 4px);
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
