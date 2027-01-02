<script lang="ts">
	/** Show the corpus day headline, harvest runs, and articles added and removed on one UTC timeline. */
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { lockReadoutHeight } from '$lib/charts/lock-readout-height';
	import { daysInWindow, type TimeWindow } from '$lib/charts/viewport';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import SlidingGroove from '$lib/components/SlidingGroove.svelte';
	import { evidenceOf, rowsOf, stateOf, unavailableDaysOf } from '$lib/console/voices/record';
	import type { RunDayGrain } from '$lib/console/project-run-day-series';
	import { createDaySelection, type SelectionStep } from '$lib/console/sync-day-selection.svelte';
	import { partialCoverage } from '$lib/data/slice-shapes';
	import { clockUtc, dayMonth, longDate } from '$lib/format';
	import { numberFormatter } from '$lib/number-format';
	import { useNumberFormat } from '$lib/number-format-context';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import CorpusAgeChart from './CorpusAgeChart.svelte';
	import CorpusCadencePlot from './CorpusCadencePlot.svelte';
	import CorpusFlowPlot from './CorpusFlowPlot.svelte';
	import CorpusHeadlines from './CorpusHeadlines.svelte';
	import {
		CORPUS_FLOW_SERIES,
		corpusItemHeading,
		deriveCorpusView,
		type CorpusSelection
	} from './corpus-charts';
	import { corpusDayAges } from './corpus-day-ages';
	import { corpusDayFlow } from './corpus-day-flow';
	import {
		corpusBucketOf,
		corpusBucketStyle,
		corpusCount,
		corpusFaultLabels,
		corpusOutcomeLabels,
		nextScheduledSlot,
		parseCorpusRuns,
		type CorpusStatus
	} from './corpus-run-rows';
	import type { OperationReading } from './operation-reads.svelte';
	import OutcomeSwatch from './OutcomeSwatch.svelte';
	import type { OperationsBlockRules } from './status-block-rules';

	let { viewport, days, knobs, chart, rules, reading, confirmed }: {
		viewport: TimeWindow | null;
		days: number;
		knobs: ConsoleConfig;
		chart: ChartConfig;
		rules: OperationsBlockRules;
		reading: OperationReading;
		confirmed: OperationReading;
	} = $props();

	const corpusConfig = __OPERATIONS_CORPUS__;

	let wideWidth = $state<number | null>(null);
	let flowWidth = $state<number | null>(null);
	let requestedGrain = $state<RunDayGrain>('day');
	const daySelection = createDaySelection<CorpusSelection>({
		same: (left, right) => left.day === right.day && left.item?.key === right.item?.key
	});

	const incomplete = $derived(
		reading.answer === 'pending' ||
		reading.answer.state === 'unreachable' ||
		reading.answer.state === 'missing' ||
		('coverage' in reading.answer && partialCoverage(reading.answer.coverage))
	);
	const parsed = $derived.by(() => {
		const held = incomplete ? rowsOf(confirmed.answer) : [];
		const rows = new Map([...held, ...rowsOf(reading.answer)]
			.map((row) => [`${row.date}/${row.run_id}/${row.attempt}`, row]));
		return parseCorpusRuns([...rows.values()]);
	});
	const calendar = $derived(viewport === null ? [] : daysInWindow(viewport));
	const unavailableDays = $derived(unavailableDaysOf(reading.answer, calendar));
	const notes = $derived(evidenceOf(reading.answer, reading.range));
	const panelState = $derived(viewport === null ? 'loading' : stateOf(reading.answer));
	const fullPlotWidth = $derived(chartWidth(wideWidth, knobs.chart_width));
	const flowPlotWidth = $derived(chartWidth(flowWidth, knobs.chart_width));

	const view = $derived(deriveCorpusView({
		runs: parsed.runs,
		calendar,
		unavailableDays,
		requestedGrain,
		// The narrowest chart decides whether every run's mark still fits.
		plotWidth: Math.min(fullPlotWidth, flowPlotWidth) - 56,
		minBarSlotPx: rules.minBlockSlotPx
	}));

	const activeSelection = $derived.by<CorpusSelection | null>(() => {
		const chosen = daySelection.active;
		if (chosen !== null) {
			const matched = chosen.item === null ? null : view.items.find((it) => it.key === chosen.item!.key) ?? null;
			return { day: chosen.day, item: matched };
		}
		const newest = view.items.at(-1) ?? null;
		return newest === null ? null : { day: newest.day, item: newest };
	});
	const isPinned = $derived(daySelection.isPinned);

	const formatter = numberFormatter(useNumberFormat());
	const formatInt = (value: number) => formatter(value, { exact: true });
	const formatCount = (value: number | null) => value === null ? 'Unknown' : formatInt(value);
	const outcome = (value: unknown) => corpusOutcomeLabels[value as CorpusStatus];
	const fault = (value: unknown) => corpusFaultLabels[value as keyof typeof corpusFaultLabels];

	const nextSlot = $derived(
		viewport === null ? null : nextScheduledSlot(Date.now(), corpusConfig.schedule_slots_utc_min)
	);
	// Re-read when the window moves at UTC midnight.
	const todayUtc = $derived(viewport === null ? null : new Date().toISOString().slice(0, 10));
	const dayFlow = $derived(corpusDayFlow(parsed.runs, calendar, daySelection.active?.day ?? null, todayUtc));
	const ages = $derived(corpusDayAges(parsed.runs, calendar));
	const latestRun = $derived(view.runsInWindow.at(-1) ?? null);
	const span = $derived(days === 1 ? 'today' : `in these ${days} days`);
	// The question this chart answers at a glance: did every removed article make way for a new one?
	const replacement = $derived.by(() => {
		const removed = view.items.reduce((sum, item) => sum + (item.evictedRows ?? 0), 0);
		const unreplaced = view.items.reduce((sum, item) => sum + item.unreplacedRows, 0);
		if (removed === 0) return `No articles were removed ${span}.`;
		if (unreplaced === 0) return `Every one of the ${formatInt(removed)} articles removed ${span} was replaced.`;
		return `${formatInt(unreplaced)} of the ${formatInt(removed)} articles removed ${span} were not replaced.`;
	});

	function handleHover(next: CorpusSelection | null) {
		daySelection.hover(next);
	}

	function handlePin(next: CorpusSelection) {
		daySelection.pin(next);
	}

	function handleStep(direction: SelectionStep) {
		const items = view.items.map((item) => ({ day: item.day, item }));
		daySelection.step(items, direction, activeSelection);
	}

	function handleClear() {
		daySelection.clear();
	}

	$effect(() => {
		void viewport?.start;
		void viewport?.end;
		daySelection.clear();
	});

	$effect(() => {
		if (parsed.ignored) console.warn(`[operations] ${parsed.ignored} invalid corpus harvest receipts were skipped.`);
	});
	const grainOptions = [
		{ value: 'run' as const, label: 'By run' },
		{ value: 'day' as const, label: 'By day' }
	];
</script>

<Panel
	id="corpus-harvester"
	title="Corpus harvester"
	note={view.autoCollapsed ? 'Daily totals for this window' : undefined}
	loading={panelState === 'loading'}
	chartHeading
	actionsOnTitle
	wide
>
	{#snippet titleHelp()}
		<ChartMethod label="How Corpus harvester works">
			{#snippet children(_close)}
				<p>
					Holds up to {formatInt(corpusConfig.capacity_rows)} articles. When full,
					{#if corpusConfig.headroom_rows > 0}
						a better article replaces a weaker one{corpusConfig.residence_days === null ? '.'
							: `; one well past the ${formatInt(corpusConfig.residence_days)}-day target may also just leave.`}
					{:else}
						an article leaves only when a better one replaces it, or it is an exact copy.
					{/if}
				</p>
				<p>
					% compares with the day before, at the same hour. Times are UTC{nextSlot === null ? '.' : `; next run ${nextSlot}.`}
				</p>
			{/snippet}
		</ChartMethod>
	{/snippet}

	{#snippet actions()}
		<div class="grain-controls">
			<SlidingGroove
				options={grainOptions}
				value={view.effectiveGrain}
				name="corpus-grain"
				ariaLabel="Corpus chart grain"
				disabled={view.autoCollapsed}
				onChange={(next) => { requestedGrain = next; handleClear(); }}
			/>
		</div>
	{/snippet}

	<div
		class="corpus-panel"
		data-corpus-state={panelState}
		data-readout-fetched
		data-panel-question="Is the harvester running, what came in and went out, is every removed article replaced, how full is the corpus and how old are its articles?"
		data-model-rule-name="corpus-harvester"
		data-model-rule="no"
		data-model-rule-none="These are stored article counts and harvest outcomes, not model setting changes."
		use:observeWidth={(next) => (wideWidth = next)}
	>
		{#if panelState === 'loading' && parsed.runs.length === 0}
			<Reserved
				panelState="loading"
				height={knobs.chart_height}
				width={knobs.chart_width}
				name="corpus-harvester"
				label="Corpus harvester"
				record
			>
				<span></span>
			</Reserved>
		{:else}
		{#if incomplete && parsed.runs.length > 0}
			<p class="warning-banner">Evidence incomplete. Showing dated last confirmed readings, not current totals.</p>
		{:else if panelState === 'missing'}
			<p class="note">No receipts have been packed yet. Missing evidence is not zero articles.</p>
		{/if}

		<!-- Band 1: the shown day's headline, the latest run and daily run cadence -->
		<div class="band">
			{#if dayFlow}
				<CorpusHeadlines flow={dayFlow} {todayUtc} {formatInt} />
			{/if}

			{#if latestRun}
				{@const status = String(latestRun.status) as CorpusStatus}
				<p class="run-line">
					<span data-corpus-outcome>
						<span class="run-mark"><OutcomeSwatch paint={corpusBucketStyle[corpusBucketOf(status)]} /></span>
						Latest run
						<time datetime={String(latestRun.observed_at_utc)}>{dayMonth(String(latestRun.date))} {clockUtc(String(latestRun.observed_at_utc))}</time>:
						<strong>{status === 'applied' ? `+${formatCount(corpusCount(latestRun.new_rows))} added` : outcome(status)}</strong>
						{#if latestRun.fault_reason}<strong>- {fault(latestRun.fault_reason)}</strong>{/if}
					</span>
					<span data-corpus-totals>
						{formatInt(view.totals.updated)} of {formatInt(view.totals.total)} runs changed the corpus
						{days === 1 ? 'today' : `in ${days} days`}{view.totals.failed > 0 ? `, ${formatInt(view.totals.failed)} failed` : ''}
					</span>
				</p>
			{/if}

			{#if view.runsInWindow.length > 0 || view.hasUnavailable}
				<CorpusCadencePlot
					{view}
					selection={activeSelection}
					pinned={isPinned}
					width={fullPlotWidth}
					density={chart.tick_density}
					{rules}
					{formatInt}
					onHover={handleHover}
					onPin={handlePin}
					onStep={handleStep}
					onClear={handleClear}
				/>
			{:else if panelState !== 'loading'}
				<p class="empty-plot">{panelState === 'missing' ? 'No receipts have been packed yet. Missing evidence is not zero articles.' : `No harvest receipts recorded in these ${days} days.`}</p>
			{/if}

			<div class="strip">
				<div class="steady-readout" data-corpus-cadence-readout>
					<div class="steady-slot" data-steady-slot>
						{#if isPinned && activeSelection}<PinChip label={dayMonth(activeSelection.day)} onClear={handleClear} />{/if}
						{#if activeSelection === null}
							<span class="steady-heading">No run selected</span>
						{:else if activeSelection.item === null}
							<strong class="steady-heading">{longDate(activeSelection.day)} UTC</strong>
						{:else}
							<strong class="steady-heading">{corpusItemHeading(activeSelection.item)}</strong>
						{/if}
					</div>
					<p class="readout" use:lockReadoutHeight>
						{#if activeSelection === null}
							<span>&nbsp;</span>
						{:else if activeSelection.item === null}
							<span>{view.unavailable.has(activeSelection.day) ? 'Evidence unavailable' : 'No harvest runs recorded'}</span>
						{:else}
							{@const item = activeSelection.item}
							<span>{outcome(item.status)}</span>
							{#if item.kind === 'run'}
								<span>- attempt {item.attempt}, {item.trigger}</span>
							{/if}
							{#if item.faultReason}
								<span>- {fault(item.faultReason)}</span>
							{/if}
						{/if}
					</p>
				</div>
				<ul class="key" aria-label="Run outcome key">
					<li><OutcomeSwatch paint={corpusBucketStyle.updated} /> Updated</li>
					<li><OutcomeSwatch paint={corpusBucketStyle.unchanged} /> No change / capped</li>
					<li><OutcomeSwatch paint={corpusBucketStyle.contended} /> Contended</li>
					<li><OutcomeSwatch paint={corpusBucketStyle.failed} /> Failed</li>
					{#if view.hasUnavailable}<li><i class="unavailable" aria-hidden="true"></i> Unavailable</li>{/if}
				</ul>
			</div>
		</div>

		<!-- Band 2: articles added and removed, one bar per day or run -->
		<div class="band">
			<article class="subcard" data-corpus-flow-card use:observeWidth={(next) => (flowWidth = next)}>
				<header class="card-head">
					<h3>Article Intake</h3>
					<span class="card-sub">Added and removed per {view.effectiveGrain === 'run' ? 'run' : 'UTC day'}</span>
				</header>
				{#if view.items.length > 0}
					<p class="verdict" data-corpus-replacement>{replacement}</p>
					<CorpusFlowPlot {view} selection={activeSelection} pinned={isPinned} width={flowPlotWidth}
						density={chart.tick_density} {formatInt}
						onHover={handleHover} onPin={handlePin} onStep={handleStep} onClear={handleClear} />
				{:else if panelState !== 'loading'}
					<p class="empty-plot">{panelState === 'missing' ? 'No receipts have been packed yet. Missing evidence is not zero articles.' : `No harvest receipts recorded in these ${days} days.`}</p>
				{/if}

				<div class="strip">
					<div class="steady-readout" data-corpus-flow-readout>
						<div class="steady-slot" data-steady-slot>
							{#if isPinned && activeSelection}<PinChip label={dayMonth(activeSelection.day)} onClear={handleClear} />{/if}
							{#if activeSelection?.item}
								<strong class="steady-heading">{corpusItemHeading(activeSelection.item)}</strong>
							{:else if activeSelection}
								<strong class="steady-heading">{longDate(activeSelection.day)} UTC</strong>
							{/if}
						</div>
						<p class="readout" use:lockReadoutHeight>
							{#if activeSelection?.item}
								{@const item = activeSelection.item}
								{#if item.newRows !== null}
									<span><strong>{formatInt(item.newRows)}</strong> added, <strong>{formatCount(item.evictedRows)}</strong> removed</span>
									{#if item.unreplacedRows > 0}<span>- {formatInt(item.unreplacedRows)} not replaced</span>{/if}
								{:else}
									<span>Not counted ({item.faultReason ? fault(item.faultReason) : outcome(item.status)})</span>
								{/if}
							{:else if activeSelection}
								<span>{view.unavailable.has(activeSelection.day) ? 'Evidence unavailable' : 'No harvest runs recorded'}</span>
							{/if}
						</p>
					</div>
					<ul class="key" aria-label="Added and removed key">
						{#each CORPUS_FLOW_SERIES as series (series.key)}
							<li><i class="sw" style:background={`var(${series.token})`} aria-hidden="true"></i> {series.label}</li>
						{/each}
						{#if view.hasUncounted}<li><i class="sw-dash" aria-hidden="true"></i> Not counted</li>{/if}
					</ul>
				</div>
			</article>
		</div>

		<!-- Band 3: how old the held articles were at each day's end -->
		<div class="band">
			<article class="subcard" data-corpus-age-card>
				<header class="card-head">
					<h3>Article age</h3>
					<span class="card-sub">Days since joining, at the end of each UTC day</span>
				</header>
				{#if ages.length > 0}
					<CorpusAgeChart {ages} days={calendar} targetDays={corpusConfig.residence_days} {chart} {formatInt} />
				{:else if panelState !== 'loading'}
					<p class="empty-plot">Article ages appear once a harvest records them.</p>
				{/if}
			</article>
		</div>

		{#if parsed.ignored}<p class="note">Some corpus receipts could not be read.</p>{/if}
		{#each notes as note (note)}<p class="note">{note}</p>{/each}
		{/if}
	</div>
</Panel>

<style>
	.corpus-panel { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); overflow-wrap: anywhere; }
	p, h3, ul { margin: 0; }
	.grain-controls { display: flex; flex-wrap: nowrap; align-items: center; }

	.warning-banner {
		padding: var(--space-2) var(--space-3);
		background: var(--judge-psi-significant, var(--color-surface-sunken));
		border: 1px solid var(--chart-run-warning);
		border-radius: var(--console-control-radius);
		font-size: var(--console-small-size);
		color: var(--color-text);
	}
	.band { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); min-inline-size: 0; }
	.band + .band { padding-block-start: var(--space-3); border-block-start: 1px solid var(--color-rule); }
	.run-line {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: var(--space-1) var(--space-3);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		color: var(--color-text-secondary);
		font-variant-numeric: tabular-nums;
	}
	.run-line strong { color: var(--color-text); font-weight: var(--console-panel-title-weight); }
	.run-mark { display: inline-flex; margin-inline-end: var(--space-1); }
	.note, .card-sub, .strip {
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}
	.subcard {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: start;
		gap: var(--space-2);
		min-inline-size: 0;
		padding: var(--space-3);
		background: var(--color-surface-raised);
		border: 1px solid var(--color-rule);
		border-radius: var(--console-panel-radius);
	}
	.card-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--space-1) var(--space-3); }
	h3 { font-size: var(--console-body-size); font-weight: var(--console-panel-title-weight); color: var(--color-text); }
	.verdict { font-size: var(--console-small-size); color: var(--color-text); }

	.empty-plot {
		padding: var(--space-4) var(--space-3);
		text-align: center;
		background: var(--color-surface-sunken);
		border: 1px dashed var(--color-rule);
		border-radius: var(--console-control-radius);
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
	}
	.strip { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-1); font-variant-numeric: tabular-nums; }
	.steady-readout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.15rem; min-inline-size: 0; }
	.steady-heading { color: var(--color-text); font-weight: var(--console-panel-title-weight); overflow: hidden; text-overflow: ellipsis; }
	.readout { display: flex; flex-wrap: wrap; align-items: baseline; align-content: flex-start; gap: 0.15rem var(--space-2); min-inline-size: 0; }
	.readout strong { color: var(--color-text); font-weight: var(--console-panel-title-weight); }
	.key { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-3); padding: 0; list-style: none; }
	.key li { display: inline-flex; align-items: center; gap: var(--space-1); white-space: nowrap; }
	.sw { display: inline-block; inline-size: var(--space-2); block-size: var(--space-2); flex: none; }
	.sw-dash { display: inline-block; inline-size: var(--space-3); block-size: 0; border-block-start: 1.5px dashed var(--color-text-tertiary); }
	.unavailable {
		display: inline-block;
		inline-size: var(--space-2);
		block-size: var(--space-2);
		box-sizing: border-box;
		border: 1px solid var(--chart-grid);
		background: repeating-linear-gradient(135deg, transparent 0 2px, var(--chart-8) 2px 3px);
	}
</style>
