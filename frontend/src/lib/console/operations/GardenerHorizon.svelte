<script lang="ts">
	/** Lay out every reported attempt as its own target on the Gardener UTC horizon. */
	import { untrack } from 'svelte';
	import { chartWidth, dayTicks, labelWidth, observeWidth } from '$lib/charts/frame';
	import { useChartLabels } from '$lib/charts/label-context';
	import { markReadout, type ReadoutFacts, type SwatchMark } from '$lib/charts/readout';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import { longDate } from '$lib/format';
	import GardenerMark from './GardenerMark.svelte';
	import {
		attemptTime, gardenerAttemptFacts, GARDENER_ATTEMPT_WORD, GARDENER_HELP_COPY,
		type GardenerAttempt, type GardenerDaySummary, type GardenerInspection
	} from './gardener-reports';
	import { layoutGardenerAttempts } from './layout-gardener-attempts';

	let { days, summaries, coarseByDay, hoverFacts, expectedShards, chosen, inspection, pinned,
		name, label, width, density, onHover, onPick, onClear }: {
		days: readonly string[];
		summaries: readonly GardenerDaySummary[];
		coarseByDay: ReadonlyMap<string, { monthlyCount: number; yearlyCount: number; squashCount: number }>;
		hoverFacts: readonly ReadoutFacts[];
		expectedShards: number;
		chosen: number;
		inspection: GardenerInspection | null;
		pinned: GardenerInspection | null;
		name: string;
		label: string;
		width: number;
		density: number;
		onHover: (next: GardenerInspection | null) => void;
		onPick: (next: GardenerInspection) => void;
		onClear: () => void;
	} = $props();

	interface Target<Run extends GardenerAttempt | null> {
		at: number;
		choice: GardenerInspection;
		run: Run;
		dayIndex: number;
	}

	const labels = useChartLabels();
	let measured = $state<number | null>(null);
	let scroller = $state<HTMLDivElement>();
	let stage = $state<HTMLDivElement>();
	const groups = $derived.by(() => {
		let at = 0;
		return summaries.map((summary, dayIndex) => {
			const target = <Run extends GardenerAttempt | null>(run: Run): Target<Run> => ({
				at: at++, choice: { day: summary.day, attempt: run?.key ?? null }, run, dayIndex
			});
			const attempts = summary.unavailable || summary.outside ? [] : [...summary.attempts].reverse().map((run) => target(run));
			return { summary, attempts, day: target(null) };
		});
	});
	const targets = $derived(groups.flatMap(({ attempts, day }) => [...attempts, day]));
	const plotWidth = $derived(chartWidth(measured, width));
	const plot = $derived(layoutGardenerAttempts(plotWidth, expectedShards, groups.map(({ attempts }) => attempts.length)));
	const fullWidth = $derived(plot.width);
	const tracks = $derived(plot.days.map(({ width: span }) => `${span}px`).join(' '));
	const axis = $derived(dayTicks(days, {
		density, columns: plot.days.map(({ center }) => center), bounds: [0, fullWidth], labels: labels()
	}));
	const readings = $derived(targets.map(({ choice, run, dayIndex }) =>
		run === null ? hoverFacts[dayIndex] : gardenerAttemptFacts(run, choice.day)));
	const shown = $derived(inspection === null ? groups[chosen]?.day.at
		: targets.find(({ choice }) => same(choice, inspection))?.at ?? groups[chosen]?.day.at);
	const sel = $derived(summaries[chosen]);
	const selectedRun = $derived(sel?.attempts.find(({ key }) => key === inspection?.attempt));
	const selectedCounts = $derived(selectedRun ?? sel);
	const selCoarse = $derived(sel ? coarseByDay.get(sel.day) : undefined);
	const readable = $derived(Boolean(sel && !sel.unavailable && !sel.outside && sel.runs > 0));
	const legend = $derived.by((): { mark: SwatchMark; label: string; help: string; count: string | number }[] => [
		{ mark: 'complete', label: 'Completed', help: GARDENER_HELP_COPY.complete, count: readable ? selectedCounts?.exhausted ?? 0 : '-' },
		{ mark: 'partial', label: 'Partial', help: GARDENER_HELP_COPY.partial, count: (selectedRun?.state ?? sel?.state) === 'partial' ? 1 : 0 },
		{ mark: 'failed', label: 'Task failed', help: GARDENER_HELP_COPY.failed, count: readable ? selectedCounts?.failed ?? 0 : 0 },
		{ mark: 'deferred', label: 'Deferred', help: GARDENER_HELP_COPY.deferred, count: readable ? selectedCounts?.deferred ?? 0 : 0 },
		{ mark: 'limit', label: 'Limit reached', help: GARDENER_HELP_COPY.limit, count: readable ? selectedCounts?.limit ?? 0 : 0 },
		{ mark: 'recovered', label: 'Recovery', help: GARDENER_HELP_COPY.recovered, count: readable ? selectedCounts?.recovered ?? 0 : 0 },
		{ mark: 'monthly', label: 'Monthly', help: GARDENER_HELP_COPY.monthly, count: selCoarse?.monthlyCount ?? 0 },
		{ mark: 'yearly', label: 'Yearly', help: GARDENER_HELP_COPY.yearly, count: selCoarse?.yearlyCount ?? 0 },
		{ mark: 'squash', label: 'Squash', help: GARDENER_HELP_COPY.squash, count: selCoarse?.squashCount ?? 0 },
		{ mark: 'no-run', label: 'No run', help: GARDENER_HELP_COPY.noRun, count: sel?.state === 'no-run' ? 1 : 0 },
		{ mark: 'awaiting', label: 'Awaiting data', help: GARDENER_HELP_COPY.awaiting, count: sel?.state === 'awaiting' ? 1 : 0 },
		{ mark: 'unavailable', label: 'Unavailable', help: GARDENER_HELP_COPY.unavailable, count: sel?.state === 'unavailable' ? 1 : 0 }
	]);

	$effect(() => {
		void days[0];
		void days.at(-1);
		const viewportWidth = plotWidth;
		const lastPage = Math.max(0, fullWidth - viewportWidth);
		const pinnedDay = untrack(() => pinned === null ? undefined : plot.days[days.indexOf(pinned.day)]);
		if (scroller) scroller.scrollLeft = pinnedDay === undefined ? lastPage
			: Math.max(0, Math.min(lastPage, pinnedDay.center - viewportWidth / 2));
	});

	function same(a: GardenerInspection, b: GardenerInspection | null): boolean {
		return a.day === b?.day && a.attempt === b.attempt;
	}

	function hoverTarget(index: number | null) {
		const target = index === null ? null : targets[index];
		onHover(target?.choice ?? null);
		if (target && stage && document.activeElement === stage) {
			stage.querySelector(`[data-readout-at="${target.at}"]`)?.scrollIntoView({
				block: 'nearest', inline: 'nearest'
			});
		}
	}

	function chooseKey(event: KeyboardEvent) {
		if (event.key === 'Escape') onClear();
		if (event.target !== stage || event.key !== 'Enter' || shown === undefined) return;
		const target = targets[shown];
		if (target) {
			event.preventDefault();
			onPick(target.choice);
		}
	}
</script>

<div class="horizon-section" data-readout-columns={days.length}>
	<div class="horizon-heading">
		<ChartMethod label="About Daily shards" text="Daily shards">
			{#snippet children()}
				<strong>Daily shards</strong>
				<p>{GARDENER_HELP_COPY.shards}</p>
			{/snippet}
		</ChartMethod>
		{#if fullWidth - plotWidth >= 1}<span>Scroll sideways for earlier days</span>{/if}
	</div>

	<div class="horizon-scroll" bind:this={scroller} use:observeWidth={(next) => { measured = next; }}>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex a11y_no_noninteractive_element_interactions (One keyboard stop for the run horizon.) -->
		<div class="horizon-stage" bind:this={stage} role="group" tabindex={targets.length ? 0 : undefined}
			aria-label={label} aria-keyshortcuts="ArrowLeft ArrowRight Home End Enter Escape"
			data-chart={name} data-chart-name={name}
			style:inline-size={`${fullWidth}px`} style:--day-tracks={tracks}
			style:--sub-cols={plot.matrix.cols} style:--cell-px={`${plot.matrix.cellPx}px`}
			style:--cell-gap={`${plot.matrix.gapPx}px`} style:--attempt-pitch={`${plot.pitch}px`}
			use:markReadout={{ count: targets.length, walk: 'row', selected: shown ?? null, onSelect: hoverTarget,
				hover: { name, readout: readings, footnote: false } }}
			onkeydowncapture={chooseKey}
		>
			<div class="horizon-columns">
				{#each groups as { summary, attempts, day } (summary.day)}
					<div class="horizon-day" data-shard-day={summary.day} data-readout-at={day.at}
						data-gardener-pin-band={pinned?.day === summary.day ? summary.day : undefined}>
						<div class="matrix-group">
							<span class="verdict-cap {summary.state}" data-tile-state={summary.state}
								style:inline-size={`${Math.max(plot.matrix.widthPx, attempts.length * plot.pitch - (plot.pitch - plot.matrix.widthPx))}px`}></span>
							<div class="attempt-matrices">
								{#each attempts as target (target.run.key)}
									{@const run = target.run}
									<button type="button" class="attempt-target ordered-matrix" tabindex="-1"
										class:inspected={same(target.choice, inspection)}
										aria-pressed={same(target.choice, pinned)}
										aria-label={`${longDate(summary.day)}, ${attemptTime(run.endedAt, summary.day)} UTC, ${GARDENER_ATTEMPT_WORD[run.state]}`}
										data-gardener-attempt={run.key} data-readout-at={target.at}
										onclick={() => onPick(target.choice)}>
										{#each run.shardStates as state, shard (shard)}
											<GardenerMark kind={state} size={plot.matrix.cellPx} tileState={state !== 'complete'} />
										{/each}
									</button>
								{:else}
									<div class="attempt-target ordered-matrix" aria-hidden="true">
										{#each summary.shardStates as state, shard (shard)}
											<GardenerMark kind={state} size={plot.matrix.cellPx} tileState={state !== 'complete'} />
										{/each}
									</div>
								{/each}
							</div>
						</div>
					</div>
				{/each}
			</div>

			<div class="attempt-counts">
				{#each groups as { summary, day }, index (summary.day)}
					{@const noun = summary.runs === 1 ? 'attempt' : 'attempts'}
					{@const total = `${summary.runs} ${noun}`}
					{@const expanded = summary.runs > 1 && plot.days[index].width >= labelWidth(total, labels()) + 8}
					<button type="button" class="attempt-count" tabindex="-1"
						class:inspected={same(day.choice, inspection)}
						class:multiple={!summary.unavailable && summary.runs > 1}
						aria-pressed={same(day.choice, pinned)}
						aria-label={`${longDate(summary.day)}: ${summary.unavailable ? 'reports unavailable' : `${total} reported`}`}
						data-readout-at={day.at} data-gardener-count={summary.day}
						onclick={() => onPick(day.choice)}>
						{#if summary.unavailable}
							<span aria-hidden="true">?</span>
						{:else if summary.runs === 0}
							<span aria-hidden="true">&mdash;</span>
						{:else}
							<span>{expanded ? total : summary.runs}</span>
						{/if}
					</button>
				{/each}
			</div>

			<div class="rollup-track" aria-hidden="true">
				{#each groups as { summary, day } (summary.day)}
					{@const coarse = coarseByDay.get(summary.day)}
					<div class="rollup-slot" data-readout-at={day.at}>
						{#if coarse && coarse.monthlyCount > 0}<GardenerMark kind="monthly" size={11} />{/if}
						{#if coarse && coarse.yearlyCount > 0}<GardenerMark kind="yearly" size={11} />{/if}
						{#if coarse && coarse.squashCount > 0}<GardenerMark kind="squash" size={12} />{/if}
					</div>
				{/each}
			</div>

			<div class="horizon-axis" aria-hidden="true">
				{#each axis as tick (tick.index)}
					{#if tick.text}
						<span class="axis-tick {tick.anchor}" class:active={inspection?.day === tick.date}
							data-readout-at={groups[tick.index]?.day.at}
							style:left={`${plot.days[tick.index].center}px`}>{tick.text}</span>
					{/if}
				{/each}
			</div>
		</div>
	</div>

	{#if sel}
		<div class="unified-strip">
			<div class="inspected-bar">
				<div class="inspected-left">
					<GardenerMark kind={selectedRun?.state ?? sel.state} size={10} />
					<strong>{longDate(sel.day)}</strong>
					{#if selectedRun}
						<span class="inspected-time">{attemptTime(selectedRun.endedAt, sel.day)}</span>
						<span>{GARDENER_ATTEMPT_WORD[selectedRun.state]} &middot; {selectedRun.shardsReported} / {expectedShards} shard slots reported</span>
					{:else}
						<span>&mdash; {sel.word} ({sel.detail})</span>
					{/if}
				</div>
			</div>
			<div class="legend-row" aria-label="Gardener key and inspected outcome counts">
				{#each legend as item (item.mark)}
					<span class="legend-item" class:muted={typeof item.count !== 'number' || item.count === 0}
						data-gardener-legend={item.mark}>
						<GardenerMark kind={item.mark} size={10} />
						<ChartMethod label={`About ${item.label}`} text={item.label}>
							{#snippet children()}
								<strong><GardenerMark kind={item.mark} size={11} />{item.label}</strong>
								<p>{item.help}</p>
							{/snippet}
						</ChartMethod>
						<span class="legend-count">{item.count}</span>
					</span>
				{/each}
			</div>
		</div>
	{/if}
</div>

<style>
	.horizon-section { display: grid; gap: var(--space-1); min-inline-size: 0; }
	.horizon-heading {
		display: flex; justify-content: space-between; gap: var(--space-2);
		color: var(--color-text-secondary); font-size: var(--console-small-size);
	}
	.horizon-scroll { overflow-x: auto; overflow-y: hidden; min-inline-size: 0; scrollbar-width: none; }
	.horizon-scroll::-webkit-scrollbar { display: none; }
	.horizon-stage { user-select: none; }
	.horizon-stage:focus-visible { outline: 2px solid var(--color-focus); outline-offset: -2px; }
	.horizon-columns, .rollup-track, .attempt-counts {
		display: grid; grid-template-columns: var(--day-tracks);
	}
	.horizon-day {
		display: flex; justify-content: center; align-items: flex-end;
		min-block-size: 4.5rem; padding-block: var(--space-2); cursor: crosshair;
	}
	.matrix-group { display: grid; justify-items: center; gap: var(--space-1); }
	.verdict-cap { block-size: 2.5px; border-radius: 1px; }
	.verdict-cap.complete { background: var(--operation-written); }
	.verdict-cap.partial { background: var(--operation-partial); }
	.verdict-cap.failed { background: var(--operation-failed); }
	.verdict-cap.no-run { border: 1px solid var(--operation-no-run); }
	.verdict-cap.awaiting { border: 1px solid var(--chart-axis); opacity: .7; }
	.verdict-cap.unavailable { background: var(--color-rule-strong); }
	.attempt-matrices { display: flex; }
	.ordered-matrix {
		display: grid; grid-template-columns: repeat(var(--sub-cols), var(--cell-px));
		gap: var(--cell-gap); justify-content: center; align-content: start;
	}
	.attempt-target {
		inline-size: var(--attempt-pitch); padding: var(--space-1) 0;
		border: 0; border-radius: var(--radius-sm); background: transparent; cursor: crosshair;
	}
	.attempt-target.inspected { outline: 1px solid var(--pin-band-side); outline-offset: -1px; }
	.attempt-target:focus-visible, .attempt-count:focus-visible {
		outline: 2px solid var(--color-focus); outline-offset: -2px;
	}
	.attempt-counts { border-block-start: 1px solid var(--color-rule); }
	.attempt-count {
		display: flex; align-items: center; justify-content: center; gap: var(--space-1);
		min-inline-size: 0; min-block-size: 1.75rem;
		border: 0;
		background: transparent; color: var(--color-text-tertiary);
		font: inherit; font-variant-numeric: tabular-nums;
		white-space: nowrap; padding: 0; cursor: pointer;
	}
	.attempt-count > span { font-size: var(--console-small-size); }
	.attempt-count.multiple { color: var(--color-text-secondary); font-weight: 600; }
	.attempt-count.inspected, .attempt-count:hover { color: var(--color-text); }
	.rollup-track { block-size: 1.1875rem; align-items: center; }
	.rollup-slot { display: flex; justify-content: center; gap: var(--space-1); }
	.horizon-axis {
		display: grid; grid-template-columns: minmax(0, 1fr); min-block-size: 1.25rem;
		border-block-start: 1px solid var(--chart-axis);
		color: var(--color-text-tertiary); font-size: var(--console-small-size);
	}
	.axis-tick {
		grid-area: 1 / 1; position: relative; justify-self: start;
		transform: translateX(-50%); white-space: nowrap;
	}
	.axis-tick.start { transform: none; }
	.axis-tick.end { transform: translateX(-100%); }
	.axis-tick.active { color: var(--color-text); font-weight: 600; }
	.unified-strip {
		display: grid; gap: var(--space-1); padding-block-start: var(--space-2);
		border-block-start: 1px solid var(--color-rule); font-size: var(--console-small-size);
	}
	.inspected-bar, .inspected-left { display: flex; align-items: center; gap: var(--space-2); }
	.inspected-bar { justify-content: space-between; min-block-size: 1.5rem; }
	.inspected-left { flex-wrap: wrap; gap: var(--space-1); color: var(--color-text-secondary); }
	.inspected-left strong { color: var(--color-text); font-weight: 600; }
	.inspected-time { font-variant-numeric: tabular-nums; }
	.legend-row { display: flex; flex-wrap: wrap; gap: var(--space-1); min-block-size: 1.5rem; }
	.legend-item {
		display: inline-flex; gap: var(--space-1); align-items: center;
		padding: var(--space-1); border-radius: var(--radius-sm); white-space: nowrap;
		color: var(--color-text-secondary); line-height: 1;
	}
	.legend-count { color: var(--color-text); font-weight: 600; font-variant-numeric: tabular-nums; }
	.legend-item.muted { color: var(--color-text-tertiary); }
	.legend-item.muted .legend-count { color: var(--color-text-tertiary); font-weight: 400; }
</style>
