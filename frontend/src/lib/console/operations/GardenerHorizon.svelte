<script lang="ts">
	/** How do daily ordered shard matrices and coarse Monthly/Yearly rollup icons align on one UTC horizon? */
	import { daySlots } from '$lib/charts/day-slots';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartLabels } from '$lib/charts/label-context';
	import { orderedMatrixLayout } from '$lib/charts/ordered-matrix';
	import { columnPick, pointerReadout, readoutMarks, type ReadoutFacts, type SwatchMark } from '$lib/charts/readout';
	import { axisLabels } from '$lib/charts/run-history';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import { longDate } from '$lib/format';
	import GardenerMark from './GardenerMark.svelte';
	import { GARDENER_HELP_COPY, type GardenerDaySummary } from './gardener-reports';

	let {
		days,
		summaries,
		coarseByDay,
		hoverFacts,
		expectedShards,
		chosen,
		pinned = null,
		deltaText = '',
		name,
		label,
		width,
		density,
		onHoverDay,
		onPick
	}: {
		days: readonly string[];
		summaries: readonly GardenerDaySummary[];
		coarseByDay: ReadonlyMap<string, { monthlyCount: number; monthlyLabel: string | null; yearlyCount: number; yearlyLabel: string | null }>;
		hoverFacts: readonly ReadoutFacts[];
		expectedShards: number;
		chosen: number;
		pinned?: number | null;
		deltaText?: string;
		name: string;
		label: string;
		width: number;
		density: number;
		onHoverDay: (day: string | null) => void;
		onPick: (column: number) => void;
	} = $props();

	const labels = useChartLabels();
	let measured = $state<number | null>(null);
	let pointed = $state<number | null>(null);

	const slots = $derived(daySlots(chartWidth(measured, width), days.length, { left: 0, right: 0 }));
	const matrix = $derived(orderedMatrixLayout(slots.slot, expectedShards));
	const axis = $derived(axisLabels([...days], { density, pitch: slots.slot, labels: labels() }));
	const marks = $derived(readoutMarks(slots.centres));
	const at = $derived(pointed === null ? chosen : pointed);
	const compactSlider = $derived(slots.slot < 10 && days.length > 1);
	const sel = $derived(summaries[at] ?? summaries[summaries.length - 1]);
	const selCoarse = $derived(sel ? coarseByDay.get(sel.day) : undefined);

	const readable = $derived(Boolean(sel && !sel.unavailable && !sel.outside && sel.runs > 0));
	const legendItems = $derived.by((): {
		id: string;
		mark: SwatchMark;
		label: string;
		popoverTitle: string;
		help: string;
		num: string | number;
		active: boolean;
	}[] => [
		{
			id: 'complete',
			mark: 'complete',
			label: 'Completed',
			popoverTitle: 'Completed',
			help: GARDENER_HELP_COPY.complete,
			num: readable && sel ? sel.exhausted : '-',
			active: Boolean(readable && sel && sel.exhausted > 0)
		},
		{
			id: 'partial',
			mark: 'partial',
			label: 'Partial',
			popoverTitle: 'Partial',
			help: GARDENER_HELP_COPY.partial,
			num: sel?.state === 'partial' ? 1 : 0,
			active: sel?.state === 'partial'
		},
		{
			id: 'failed',
			mark: 'failed',
			label: 'Task failed',
			popoverTitle: 'Task failed',
			help: GARDENER_HELP_COPY.failed,
			num: readable && sel ? sel.failed : 0,
			active: Boolean(readable && sel && sel.failed > 0)
		},
		{
			id: 'deferred',
			mark: 'deferred',
			label: 'Deferred',
			popoverTitle: 'Deferred',
			help: GARDENER_HELP_COPY.deferred,
			num: readable && sel ? sel.deferred : 0,
			active: Boolean(readable && sel && sel.deferred > 0)
		},
		{
			id: 'limit',
			mark: 'limit',
			label: 'Limit reached',
			popoverTitle: 'Limit reached',
			help: GARDENER_HELP_COPY.limit,
			num: readable && sel ? sel.limit : 0,
			active: Boolean(readable && sel && sel.limit > 0)
		},
		{
			id: 'recovered',
			mark: 'recovered',
			label: 'Recovery',
			popoverTitle: 'Recovery',
			help: GARDENER_HELP_COPY.recovered,
			num: readable && sel ? sel.recovered : 0,
			active: Boolean(readable && sel && sel.recovered > 0)
		},
		{
			id: 'monthly',
			mark: 'monthly',
			label: 'Monthly',
			popoverTitle: 'Monthly rollup',
			help: GARDENER_HELP_COPY.monthly,
			num: selCoarse?.monthlyCount ?? 0,
			active: (selCoarse?.monthlyCount ?? 0) > 0
		},
		{
			id: 'yearly',
			mark: 'yearly',
			label: 'Yearly',
			popoverTitle: 'Yearly rollup',
			help: GARDENER_HELP_COPY.yearly,
			num: selCoarse?.yearlyCount ?? 0,
			active: (selCoarse?.yearlyCount ?? 0) > 0
		},
		{
			id: 'no-run',
			mark: 'no-run',
			label: 'No run',
			popoverTitle: 'No run recorded',
			help: GARDENER_HELP_COPY.noRun,
			num: sel?.state === 'no-run' ? 1 : 0,
			active: sel?.state === 'no-run'
		},
		{
			id: 'awaiting',
			mark: 'awaiting',
			label: 'Awaiting data',
			popoverTitle: 'Awaiting data',
			help: GARDENER_HELP_COPY.awaiting,
			num: sel?.state === 'awaiting' ? 1 : 0,
			active: sel?.state === 'awaiting'
		},
		{
			id: 'unavailable',
			mark: 'unavailable',
			label: 'Unavailable',
			popoverTitle: 'Unavailable',
			help: GARDENER_HELP_COPY.unavailable,
			num: sel?.state === 'unavailable' ? 1 : 0,
			active: sel?.state === 'unavailable'
		}
	]);

	function selectHover(column: number | null) {
		pointed = column;
		onHoverDay(column === null ? null : (days[column] ?? null));
	}
</script>

<div class="horizon-section" data-readout-columns={days.length}>
	<div class="horizon-eyebrow">
		<ChartMethod label="About Daily shards" text="Daily shards">
			{#snippet children()}
				<strong>Daily shards</strong>
				<p>{GARDENER_HELP_COPY.shards}</p>
			{/snippet}
		</ChartMethod>
	</div>

	<div class="horizon-measure" use:observeWidth={(next) => { measured = next; }}>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (Single keyboard tab stop for day horizon.) -->
		<div
			class="horizon-stage"
			role="group"
			aria-label={label}
			tabindex={days.length > 0 ? 0 : undefined}
			aria-keyshortcuts={days.length > 1 ? 'ArrowLeft ArrowRight Enter Escape' : undefined}
			data-chart={name}
			data-chart-name={name}
			style:--day-cols={days.length}
			use:pointerReadout={{
				marks,
				width: slots.width,
				selected: at,
				onSelect: selectHover,
				hover: { name, readout: hoverFacts, footnote: false }
			}}
			use:columnPick={{
				marks,
				width: slots.width,
				showing: at,
				onPick
			}}
		>
			<div class="horizon-band-layer" aria-hidden="true">
				{#if pinned !== null && pinned >= 0 && pinned < days.length}
					<div
						class="console-pin-band"
						style:left={`${(pinned / days.length) * 100}%`}
						style:width={`${(1 / days.length) * 100}%`}
						data-gardener-pin-band={days[pinned]}
					></div>
				{/if}
				{#if pointed !== null && pointed !== pinned && pointed >= 0 && pointed < days.length}
					<div
						class="console-hover-guide"
						style:left={`${(pointed / days.length) * 100}%`}
						style:width={`${(1 / days.length) * 100}%`}
					></div>
				{:else if pinned === null && at >= 0 && at < days.length}
					<div
						class="console-hover-guide"
						style:left={`${(at / days.length) * 100}%`}
						style:width={`${(1 / days.length) * 100}%`}
					></div>
				{/if}
			</div>

			<div class="horizon-columns">
				{#each summaries as summary, index (days[index])}
					<div class="horizon-day" data-shard-day={days[index]}>
						<div class="ordered-matrix-wrap">
							<span
								class="verdict-cap {summary.state}"
								style:--matrix-w={`${matrix.widthPx}px`}
								data-tile-state={summary.state}
							></span>
							<div
								class="ordered-matrix"
								style:--sub-cols={matrix.cols}
								style:--cell-px={`${matrix.cellPx}px`}
								style:--cell-gap={`${matrix.gapPx}px`}
							>
								{#each summary.shardStates as seg, shardIdx (shardIdx)}
									<GardenerMark kind={seg} size={matrix.cellPx} tileState={seg !== 'complete'} />
								{/each}
							</div>
						</div>
					</div>
				{/each}
			</div>

			<div class="rollup-track" aria-hidden="true">
				{#each days as day (day)}
					{@const coarse = coarseByDay.get(day)}
					<div class="rollup-slot">
						{#if coarse && coarse.monthlyCount > 0}
							<GardenerMark kind="monthly" size={11} />
						{/if}
						{#if coarse && coarse.yearlyCount > 0}
							<GardenerMark kind="yearly" size={11} />
						{/if}
					</div>
				{/each}
			</div>

			<div class="horizon-axis" aria-hidden="true">
				{#each axis as tick (tick.column)}
					<span
						class="axis-tick {tick.align}"
						class:active={tick.column - 1 === at}
						style:grid-column={tick.column}
					>
						{tick.text}
					</span>
				{/each}
			</div>
		</div>
	</div>

	{#if compactSlider}
		<label class="scrubber">
			<span>Inspect day</span>
			<input
				type="range"
				min="0"
				max={days.length - 1}
				step="1"
				value={chosen}
				aria-valuetext={days[chosen] ? longDate(days[chosen]) : undefined}
				oninput={(event) => {
					selectHover(null);
					onPick(event.currentTarget.valueAsNumber);
				}}
			/>
		</label>
	{/if}

	{#if sel}
		<div class="unified-strip">
			<div class="inspected-bar">
				<div class="inspected-left">
					<GardenerMark kind={sel.state} size={10} />
					<strong>{longDate(sel.day)}</strong>
					<span>&mdash; {sel.word} ({sel.detail})</span>
				</div>
				{#if deltaText}
					<span class="inspected-delta">{deltaText}</span>
				{/if}
			</div>

			<div class="legend-row" aria-label="Gardener key and inspected day counts">
				{#each legendItems as item (item.id)}
					<span class="lc-item" class:muted={!item.active}>
						<GardenerMark kind={item.mark} size={10} />
						<ChartMethod label={`About ${item.label}`} text={item.label}>
							{#snippet children()}
								<strong><GardenerMark kind={item.mark} size={11} />{item.popoverTitle}</strong>
								<p>{item.help}</p>
							{/snippet}
						</ChartMethod>
						<span class="lc-num">{item.num}</span>
					</span>
				{/each}
			</div>
		</div>
	{/if}
</div>

<style>
	.horizon-section {
		display: grid;
		gap: var(--space-1);
		min-inline-size: 0;
	}
	.horizon-eyebrow {
		display: flex;
		align-items: center;
		font-size: var(--console-small-size);
		color: var(--color-text-secondary);
		min-block-size: 1.125rem;
	}

	.horizon-measure {
		min-inline-size: 0;
	}
	.horizon-stage {
		position: relative;
		user-select: none;
		cursor: crosshair;
	}
	.horizon-stage:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.horizon-band-layer {
		position: absolute;
		inset: 0 0 1.125rem 0;
		pointer-events: none;
		z-index: 1;
	}
	.console-pin-band {
		position: absolute;
		inset-block: 0;
		background: var(--pin-band-fill);
		border-inline: 1px solid var(--pin-band-side);
	}
	.console-hover-guide {
		position: absolute;
		inset-block: 0;
		background: var(--pin-band-hover-fill);
	}
	.console-hover-guide::after {
		content: '';
		position: absolute;
		inset-block: 0;
		inset-inline-start: 50%;
		inline-size: 1px;
		transform: translateX(-0.5px);
		background: var(--chart-crosshair);
		opacity: 0.78;
	}

	.horizon-columns {
		position: relative;
		z-index: 2;
		display: grid;
		grid-template-columns: repeat(var(--day-cols), minmax(0, 1fr));
		align-items: stretch;
		border-block-end: 1px solid var(--chart-axis);
	}
	.horizon-day {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: flex-end;
		padding: 6px 1px 5px;
		min-block-size: 3.75rem;
	}
	.ordered-matrix-wrap {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 3px;
	}
	.verdict-cap {
		inline-size: var(--matrix-w, 20px);
		block-size: 2.5px;
		border-radius: 1px;
		flex: 0 0 2.5px;
		box-sizing: border-box;
	}
	.verdict-cap.complete {
		background: var(--operation-written);
	}
	.verdict-cap.partial {
		background: var(--operation-partial);
	}
	.verdict-cap.failed {
		background: var(--operation-failed);
	}
	.verdict-cap.no-run {
		border: 1px solid var(--operation-no-run);
		background: transparent;
	}
	.verdict-cap.awaiting {
		border: 1px solid var(--chart-axis);
		background: transparent;
		opacity: 0.7;
	}
	.verdict-cap.unavailable {
		background: var(--color-rule-strong);
	}

	.ordered-matrix {
		display: grid;
		grid-template-columns: repeat(var(--sub-cols, 2), var(--cell-px, 10px));
		gap: var(--cell-gap, 2px);
		justify-content: center;
		align-content: start;
	}

	.rollup-track {
		position: relative;
		z-index: 2;
		display: grid;
		grid-template-columns: repeat(var(--day-cols), minmax(0, 1fr));
		block-size: 1.1875rem;
		align-items: center;
		margin-block-start: 2px;
	}
	.rollup-slot {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 2px;
	}

	.horizon-axis {
		display: grid;
		grid-template-columns: repeat(var(--day-cols), minmax(0, 1fr));
		block-size: 1.125rem;
		align-items: center;
		color: var(--color-text-tertiary);
		font-size: var(--console-small-size);
	}
	.axis-tick {
		white-space: nowrap;
		justify-self: center;
		font-variant-numeric: tabular-nums;
	}
	.axis-tick.start {
		justify-self: start;
	}
	.axis-tick.end {
		justify-self: end;
	}
	.axis-tick.active {
		color: var(--color-text);
		font-weight: 600;
	}

	.scrubber {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--console-small-size);
		color: var(--color-text-secondary);
		padding-block-start: 2px;
	}
	.scrubber input {
		flex: 1;
		accent-color: var(--color-accent);
	}

	.unified-strip {
		display: grid;
		gap: 6px;
		padding-block-start: var(--space-2);
		border-block-start: 1px solid var(--color-rule);
		font-size: var(--console-small-size);
	}
	.inspected-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		block-size: 1.375rem;
		min-inline-size: 0;
	}
	.inspected-left {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		line-height: 1;
		min-inline-size: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--color-text-secondary);
	}
	.inspected-left strong {
		color: var(--color-text);
		font-weight: 600;
	}
	.inspected-delta {
		color: var(--color-text-secondary);
		white-space: nowrap;
		flex: none;
		font-variant-numeric: tabular-nums;
	}
	@media (max-width: 640px) {
		.inspected-delta {
			display: none;
		}
	}

	.legend-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 5px 8px;
		min-block-size: 1.375rem;
	}
	.lc-item {
		display: inline-flex;
		align-items: center;
		gap: 4.5px;
		line-height: 1;
		color: var(--color-text-secondary);
		white-space: nowrap;
	}
	.lc-num {
		display: inline-block;
		min-inline-size: 1.4ch;
		text-align: end;
		font-weight: 600;
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
	}
	.lc-item.muted {
		color: var(--color-text-tertiary);
	}
	.lc-item.muted .lc-num {
		color: var(--color-text-tertiary);
		font-weight: 400;
	}
</style>
