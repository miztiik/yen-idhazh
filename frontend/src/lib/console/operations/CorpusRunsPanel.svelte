<script lang="ts">
	/** Show harvest cadence, storage, removals and intake yield on one UTC timeline. */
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
	import { dayMonth, longDate } from '$lib/format';
	import { numberFormatter } from '$lib/number-format';
	import { useNumberFormat } from '$lib/number-format-context';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import CorpusBarPlot from './CorpusBarPlot.svelte';
	import CorpusCadencePlot from './CorpusCadencePlot.svelte';
	import CorpusThermalMeter from './CorpusThermalMeter.svelte';
	import {
		CORPUS_YIELD_SERIES,
		corpusItemHeading,
		deriveCorpusView,
		type CorpusPlotItem,
		type CorpusSelection
	} from './corpus-charts';
	import {
		corpusBucketOf,
		corpusBucketStyle,
		corpusCount,
		corpusFaultLabels,
		corpusOutcomeLabels,
		corpusProgress,
		formatStorageBytes,
		nextMonthReset,
		nextScheduledSlot,
		parseCorpusRuns,
		type CorpusStatus
	} from './corpus-run-rows';
	import { utcTime } from './gardener-activity';
	import type { OperationReading } from './operation-reads.svelte';
	import OutcomeSwatch from './OutcomeSwatch.svelte';
	import type { OperationsBlockRules } from './status-block-rules';

	let { viewport, days, knobs, chart, rules, reading, confirmed }: {
		viewport: TimeWindow | null;
		days: number;
		knobs: ConsoleConfig;
		chart: Pick<ChartConfig, 'tick_density' | 'readout_max_share'>;
		rules: OperationsBlockRules;
		reading: OperationReading;
		confirmed: OperationReading;
	} = $props();

	const corpusConfig = __OPERATIONS_CORPUS__;

	let wideWidth = $state<number | null>(null);
	let leftWidth = $state<number | null>(null);
	let rightWidth = $state<number | null>(null);
	let requestedGrain = $state<RunDayGrain>('run');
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
	const progress = $derived(viewport === null ? null : corpusProgress(parsed.runs, viewport));
	const defaultMonthlyTarget = $derived(
		corpusCount(progress?.progress?.month_target_rows) ?? corpusCount(progress?.previous?.month_target_rows) ?? 1
	);
	const notes = $derived(evidenceOf(reading.answer, reading.range));
	const panelState = $derived(viewport === null ? 'loading' : stateOf(reading.answer));
	const fullPlotWidth = $derived(chartWidth(wideWidth, knobs.chart_width));
	const storedPlotWidth = $derived(chartWidth(leftWidth, Math.floor(knobs.chart_width / 2)));
	const replacedPlotWidth = $derived(chartWidth(rightWidth, Math.floor(knobs.chart_width / 2)));

	const view = $derived(deriveCorpusView({
		runs: parsed.runs,
		calendar,
		unavailableDays,
		requestedGrain,
		plotWidth: fullPlotWidth - 56,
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
	const hasMonthReading = (item: CorpusPlotItem) => item.monthReplacedAfter !== null && item.monthTargetRows !== null;
	// The pin, not a passing hover, decides which right-hand card is shown.
	const pinnedMonth = $derived(
		view.items.find((item) => item.key === daySelection.pinned?.item?.key && hasMonthReading(item)) ?? null
	);
	const historicalMonth = $derived(pinnedMonth !== null || progress?.stored?.rotation_month != null);

	const formatter = numberFormatter(useNumberFormat());
	const formatInt = (value: number) => formatter(value, { exact: true });
	const formatCount = (value: unknown) => typeof value === 'number' ? formatter(value, { exact: true }) : 'Unknown';
	const formatPct = (value: number) => formatter(value, { si: false });
	const outcome = (value: unknown) => corpusOutcomeLabels[value as CorpusStatus];
	const fault = (value: unknown) => corpusFaultLabels[value as keyof typeof corpusFaultLabels];

	const nextSlot = $derived(
		viewport === null ? null : nextScheduledSlot(Date.now(), corpusConfig.schedule_slots_utc_min)
	);
	const storedRows = $derived(progress?.stored ? corpusCount(progress.stored.rows_after) : null);
	const storedCap = $derived(progress?.stored ? corpusCount(progress.stored.capacity_rows) : null);
	const storedBytes = $derived(progress?.stored ? corpusCount(progress.stored.stored_bytes) : null);
	const storedSummary = $derived(
		storedRows !== null && storedCap !== null ? { rowsAfter: storedRows, capacityRows: storedCap } : null
	);
	const storedDayAdded = $derived.by(() => {
		if (!progress?.stored) return null;
		const day = String(progress.stored.date);
		const runs = view.byDay.get(day) ?? [];
		return runs.reduce((sum, row) => sum + (corpusCount(row.new_rows) ?? 0), 0);
	});
	const latestVerifiedReplaced = $derived(view.items.findLast(hasMonthReading) ?? null);
	const thermalItem = $derived(
		activeSelection?.item && hasMonthReading(activeSelection.item)
			? activeSelection.item
			: pinnedMonth ?? latestVerifiedReplaced
	);
	const hasVerifiedStored = $derived(view.items.some((item) => item.rowsAfter !== null));
	const hasVerifiedReplaced = $derived(latestVerifiedReplaced !== null);
	const latestRemoval = $derived(view.items.findLast((item) => item.evictedRows !== null) ?? null);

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
	const panelNote = $derived(
		view.autoCollapsed
			? 'Harvest cadence, article storage, removals, and intake yield, in UTC - daily totals for this window'
			: 'Harvest cadence, article storage, removals, and intake yield, in UTC'
	);
</script>

<Panel
	id="corpus-harvester"
	title="Corpus harvester"
	note={panelNote}
	loading={panelState === 'loading'}
	chartHeading
	wide
>
	{#snippet titleHelp()}
		<ChartMethod label="How Corpus harvester works">
			{#snippet children(_close)}
				<p>
					Keeps up to {formatInt(corpusConfig.capacity_rows)} articles. Good new material can fill vacancies
					or replace older articles. Weak supply can leave space unfilled.
					{#if corpusConfig.residence_days !== null}
						The rolling residence target is {formatInt(corpusConfig.residence_days)} days, not an expiry date.
					{/if}
				</p>
				<p>
					Runs inside Content refresh across {corpusConfig.schedule_slots_utc_min.length || 'scheduled'} daily UTC slots
					plus manual dispatches. Counts come from verified harvest-corpus-runs receipts.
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
		data-panel-question="Is the harvester running on schedule, how full is the corpus, how much of this month's replacement goal is met, and where are intake files lost?"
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

		<!-- Band 1: Verdict strip + daily run cadence -->
		<div class="band">
			<div class="lead">
				<p class="milestone" data-corpus-outcome>
					{#if progress?.latest}
						{@const latestStatus = String(progress.latest.status) as CorpusStatus}
						<OutcomeSwatch paint={corpusBucketStyle[corpusBucketOf(latestStatus)]} headline />
						<strong>{outcome(latestStatus)}</strong>
						<time datetime={String(progress.latest.observed_at_utc)}>{utcTime(String(progress.latest.observed_at_utc))}</time>
						{#if corpusCount(progress.latest.new_rows) !== null}
							<span class="meta">+{formatCount(progress.latest.new_rows)} admitted</span>
						{:else if progress.latest.fault_reason}
							<span class="meta">{fault(progress.latest.fault_reason)}</span>
						{/if}
					{:else if panelState !== 'loading'}
						<OutcomeSwatch paint={corpusBucketStyle.unchanged} headline />
						<span>{incomplete || panelState === 'missing' ? 'Corpus outcome unknown. No receipt is available.' : `No harvest receipt recorded in these ${days} days.`}</span>
					{/if}
					{#if nextSlot}
						<span class="slot-pill">Next scheduled slot: <strong>{nextSlot}</strong></span>
					{/if}
				</p>

				<dl class="receipt" data-corpus-totals>
					<dt>{formatInt(view.totals.updated)} updated / {formatInt(view.totals.total)} {view.totals.total === 1 ? 'run' : 'runs'} ({days}d)</dt>
					<dd>
						{formatInt(view.totals.unchanged)} no-change
						/ {formatInt(view.totals.contended)} contended
						/ {formatInt(view.totals.failed)} failed
					</dd>
				</dl>
			</div>

			{#if view.runsInWindow.length > 0 || view.hasUnavailable}
				<CorpusCadencePlot
					{view}
					selection={activeSelection}
					pinned={isPinned}
					width={fullPlotWidth}
					density={chart.tick_density}
					{rules}
					{formatInt}
					{formatPct}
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

		<!-- Band 2: Paired storage capacity (left) and monthly replacement + thermal meter (right) -->
		<div class="band">
			<div class="band-two">
				<article class="subcard" data-corpus-stored use:observeWidth={(next) => (leftWidth = next)}>
					<header class="card-head">
						<h3>Articles stored</h3>
						{#if progress?.stored}
							<span class="card-sub">Confirmed <time datetime={String(progress.stored.observed_at_utc)}>{utcTime(String(progress.stored.observed_at_utc))}</time></span>
						{/if}
					</header>
					<p class="count">
						{formatCount(progress?.stored?.rows_after)} / {formatCount(progress?.stored?.capacity_rows)} <span>capacity</span>
						{#if storedRows !== null && storedCap !== null && storedCap > 0}
							<span class="kpi-meta">
								{formatPct((storedRows / storedCap) * 100)}% full
								{#if storedDayAdded !== null && progress?.stored} - +{formatInt(storedDayAdded)} on {dayMonth(String(progress.stored.date))}{/if}
							</span>
						{/if}
					</p>
					{#if storedRows !== null && storedCap !== null}
						{@const vacancies = Math.max(0, storedCap - storedRows)}
						<p class="phase-pill">
							{#if vacancies > 0}
								<strong>{historicalMonth ? 'Growing' : 'Room available'}</strong> - {formatInt(vacancies)} vacancies open{#if storedBytes !== null}{' - '}{formatStorageBytes(storedBytes)} stored{/if}
							{:else}
								<strong>At full capacity</strong>{#if storedBytes !== null}{' - '}{formatStorageBytes(storedBytes)} stored{/if}
							{/if}
						</p>
					{/if}

					{#if hasVerifiedStored}
						<CorpusBarPlot
							kind="stored"
							{view}
							selection={activeSelection}
							pinned={isPinned}
							width={storedPlotWidth}
							density={chart.tick_density}
							defaultCapacity={corpusConfig.capacity_rows}
							{defaultMonthlyTarget}
							{storedSummary}
							{formatInt}
							{formatPct}
							onHover={handleHover}
							onPin={handlePin}
							onStep={handleStep}
							onClear={handleClear}
						/>
					{:else if panelState !== 'loading'}
						<p class="empty-plot">No verified storage counts in this window.</p>
					{/if}

					<div class="strip">
						<div class="steady-readout" data-corpus-stored-readout>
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
									{#if item.rowsAfter !== null && item.capacityRows !== null}
										<span>{formatInt(item.rowsAfter)} / {formatInt(item.capacityRows)} ({formatPct((item.rowsAfter / item.capacityRows) * 100)}%)</span>
										<span>- {item.newRows === null ? 'Articles admitted Unknown' : `+${formatInt(item.newRows)} admitted`}</span>
									{:else}
										<span>Storage count not verified - Articles admitted Unknown</span>
									{/if}
								{:else if activeSelection}
									<span>{view.unavailable.has(activeSelection.day) ? 'Evidence unavailable' : 'No harvest runs recorded'}</span>
								{/if}
							</p>
						</div>
						<ul class="key" aria-label="Articles stored key">
							<li><i class="sw" style:background="var(--chart-measure)" aria-hidden="true"></i> Held</li>
							<li><i class="sw" style:background="var(--chart-published)" aria-hidden="true"></i> Newly admitted</li>
						</ul>
					</div>
				</article>

				{#if historicalMonth}
				<article class="subcard" data-corpus-month use:observeWidth={(next) => (rightWidth = next)}>
					<header class="card-head">
						<h3>Older articles replaced - {pinnedMonth?.rotationMonth ?? progress?.month ?? 'UTC month pending'} UTC</h3>
						{#if pinnedMonth}
							<span class="card-sub">Selected historical reading</span>
						{:else if progress?.progress}
							<span class="card-sub">Confirmed <time datetime={String(progress.progress.observed_at_utc)}>{utcTime(String(progress.progress.observed_at_utc))}</time></span>
						{/if}
					</header>
					<p class="count">
						{formatCount(pinnedMonth?.monthReplacedAfter ?? progress?.progress?.month_replaced_after)} /
						{formatCount(pinnedMonth?.monthTargetRows ?? progress?.progress?.month_target_rows)} <span>monthly goal</span>
						{#if !pinnedMonth && progress?.progress && typeof progress.progress.capacity_rows === 'number' && progress.progress.capacity_rows > 0}
							<span class="kpi-meta">
								{formatPct((Number(progress.progress.month_replaced_after) / progress.progress.capacity_rows) * 100)}% of {formatCount(progress.progress.capacity_rows)} capacity replaced
							</span>
						{/if}
					</p>
					{#if !pinnedMonth && progress?.progress}
						{@const replacedNow = Number(progress.progress.month_replaced_after)}
						{@const targetNow = Number(progress.progress.month_target_rows)}
						{@const monthCode = String(progress.progress.rotation_month)}
						<p class="phase-pill">
							{#if storedSummary !== null && storedSummary.rowsAfter < storedSummary.capacityRows}
								<strong>Filling vacancies</strong> - {formatInt(storedSummary.capacityRows - storedSummary.rowsAfter)} slots left before rotation starts
							{:else if replacedNow >= targetNow}
								<strong>Monthly limit reached</strong> - resets {nextMonthReset(monthCode)}
							{:else}
								<strong>Rotating oldest opening window</strong> - {formatInt(targetNow - replacedNow)} left - resets {nextMonthReset(monthCode)}
							{/if}
						</p>
					{:else if !pinnedMonth && progress?.previous}
						<p class="note">
							Last confirmed: {formatCount(progress.previous.month_replaced_after)} / {formatCount(progress.previous.month_target_rows)} goal in {String(progress.previous.rotation_month)} UTC,
							<time datetime={String(progress.previous.observed_at_utc)}>{utcTime(String(progress.previous.observed_at_utc))}</time>. Not this month's progress.
						</p>
					{/if}

					{#if hasVerifiedReplaced}
						<CorpusBarPlot
							kind="replaced"
							{view}
							selection={activeSelection}
							pinned={isPinned}
							width={replacedPlotWidth}
							density={chart.tick_density}
							defaultCapacity={corpusConfig.capacity_rows}
							{defaultMonthlyTarget}
							{storedSummary}
							{formatInt}
							{formatPct}
							onHover={handleHover}
							onPin={handlePin}
							onStep={handleStep}
							onClear={handleClear}
						/>
						{#if thermalItem !== null}
							<CorpusThermalMeter item={thermalItem} {formatInt} {formatPct} />
						{/if}
					{:else if panelState !== 'loading'}
						<p class="empty-plot">No verified monthly replacement readings in this window.</p>
					{/if}

					<div class="strip">
						<div class="steady-readout" data-corpus-replaced-readout>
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
									{#if item.monthReplacedAfter !== null && item.monthTargetRows !== null}
										<span>Older articles replaced {item.monthEvictedRows === null ? 'Unknown' : formatInt(item.monthEvictedRows)}</span>
										<span>- Month cumulative: {formatInt(item.monthReplacedAfter)} / {formatInt(item.monthTargetRows)}</span>
									{:else}
										<span>Replacement count not verified on this attempt</span>
									{/if}
								{:else if activeSelection}
									<span>{view.unavailable.has(activeSelection.day) ? 'Evidence unavailable' : 'No harvest runs recorded'}</span>
								{/if}
							</p>
						</div>
					</div>
				</article>
				{:else}
					<article class="subcard" data-corpus-removals use:observeWidth={(next) => (rightWidth = next)}>
						<header class="card-head">
							<h3>Articles removed</h3>
							{#if latestRemoval?.removalObservedAt}
								<span class="card-sub">{latestRemoval.partialRemovals ? 'Partial, through' : 'Confirmed'}
									<time datetime={latestRemoval.removalObservedAt}>{utcTime(latestRemoval.removalObservedAt)}</time>
								</span>
							{/if}
						</header>
						<p class="count">
							{formatCount(latestRemoval?.evictedRows)} <span>removed</span>
							{#if latestRemoval?.newRows != null}
								<span class="kpi-meta">+{formatInt(latestRemoval.newRows)} admitted {view.effectiveGrain === 'day' ? 'that day' : 'that run'}</span>
							{/if}
						</p>
						{#if latestRemoval}
							<CorpusBarPlot kind="removed" {view} selection={activeSelection} pinned={isPinned}
								width={replacedPlotWidth} density={chart.tick_density} defaultCapacity={corpusConfig.capacity_rows}
								{defaultMonthlyTarget} {storedSummary} {formatInt} {formatPct}
								onHover={handleHover} onPin={handlePin} onStep={handleStep} onClear={handleClear} />
						{:else if panelState !== 'loading'}
							<p class="empty-plot">No verified removals in this window.</p>
						{/if}
						<div class="strip">
							<div class="steady-readout" data-corpus-removed-readout>
								<div class="steady-slot" data-steady-slot>
									{#if isPinned && activeSelection}<PinChip label={dayMonth(activeSelection.day)} onClear={handleClear} />{/if}
									{#if activeSelection?.item}
										<strong class="steady-heading">{corpusItemHeading(activeSelection.item)}</strong>
									{:else if activeSelection}
										<strong class="steady-heading">{longDate(activeSelection.day)} UTC</strong>
									{/if}
								</div>
								<p class="readout" use:lockReadoutHeight>
									{#if activeSelection?.item && activeSelection.item.evictedRows !== null}
										{formatInt(activeSelection.item.evictedRows)} removed - {formatCount(activeSelection.item.newRows)} admitted
										{#if activeSelection.item.partialRemovals}<span>- Some attempts uncounted</span>{/if}
									{:else if activeSelection}
										{view.unavailable.has(activeSelection.day) ? 'Evidence unavailable' : 'No verified removal count'}
									{/if}
								</p>
							</div>
						</div>
					</article>
				{/if}
			</div>
		</div>

		<!-- Band 3: 100% normalized intake yield and rejections -->
		<div class="band" data-corpus-yield>
			<header class="card-head">
				<h3>Intake yield &amp; rejections</h3>
				<span class="card-sub">
					{view.effectiveGrain === 'run' ? '100% of assessed files per run (grouped by UTC day)' : '100% of assessed files per UTC day'}
				</span>
			</header>

			{#if view.items.length > 0}
				<CorpusBarPlot
					kind="yield"
					{view}
					selection={activeSelection}
					pinned={isPinned}
					width={fullPlotWidth}
					density={chart.tick_density}
					defaultCapacity={corpusConfig.capacity_rows}
					{defaultMonthlyTarget}
					{storedSummary}
					{formatInt}
					{formatPct}
					onHover={handleHover}
					onPin={handlePin}
					onStep={handleStep}
					onClear={handleClear}
				/>
			{:else if panelState !== 'loading'}
				<p class="empty-plot">{panelState === 'missing' ? 'No receipts have been packed yet. Missing evidence is not zero articles.' : `No intake records in these ${days} days.`}</p>
			{/if}

			<div class="strip">
				<div class="steady-readout" data-corpus-yield-readout>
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
							{#if item.parts}
								{@const p = item.parts}
								<span><strong>{formatInt(p.obs)}</strong> assessed:</span>
								<span>Admitted {formatInt(p.admitted)} ({formatPct((p.admitted / p.obs) * 100)}%)</span>
								<span>/ Held {formatInt(p.held)} ({formatPct((p.held / p.obs) * 100)}%)</span>
								<span>/ Fetch {formatInt(p.fetch)} ({formatPct((p.fetch / p.obs) * 100)}%)</span>
								<span>/ Extract {formatInt(p.extract)} ({formatPct((p.extract / p.obs) * 100)}%)</span>
								<span>/ Quality {formatInt(p.quality)} ({formatPct((p.quality / p.obs) * 100)}%)</span>
								{#if p.invalid > 0}<span>/ Invalid {formatInt(p.invalid)} ({formatPct((p.invalid / p.obs) * 100)}%)</span>{/if}
								{#if item.truncatedCandidates !== null && item.truncatedCandidates > 0}
									<span>/ Truncated {formatInt(item.truncatedCandidates)}</span>
								{/if}
							{:else}
								<span>Input not read ({item.faultReason ? fault(item.faultReason) : outcome(item.status)})</span>
							{/if}
						{:else if activeSelection}
							<span>{view.unavailable.has(activeSelection.day) ? 'Evidence unavailable' : 'No harvest runs recorded'}</span>
						{/if}
					</p>
				</div>
				<ul class="key" aria-label="Intake yield key">
					{#each CORPUS_YIELD_SERIES.filter((s) => !s.optional || view.hasInvalid) as series (series.key)}
						<li><i class="sw" style:background={`var(${series.token})`} aria-hidden="true"></i> {series.label}</li>
					{/each}
					{#if view.hasZeroObs}
						<li><i class="sw-dash" aria-hidden="true"></i> Input not read</li>
					{/if}
				</ul>
			</div>
		</div>

		{#if parsed.ignored}<p class="note">Some corpus receipts could not be read.</p>{/if}
		{#each notes as note (note)}<p class="note">{note}</p>{/each}
		{/if}
	</div>
</Panel>

<style>
	.corpus-panel { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); overflow-wrap: anywhere; }
	p, h3, dl, dd, ul { margin: 0; }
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
	.lead { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--space-2) var(--space-3); }
	.milestone { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-1) var(--space-2); font-variant-numeric: tabular-nums; }
	.milestone time, .meta, .note, .card-sub, .receipt, .strip {
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
	}
	.slot-pill, .phase-pill {
		display: inline-flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-1);
		justify-self: start;
		padding: calc(var(--space-1) / 2) var(--space-2);
		border-radius: var(--console-control-radius);
		background: var(--color-surface-sunken);
		border: 1px solid var(--color-rule);
		font-size: var(--console-small-size);
		color: var(--color-text-secondary);
		font-variant-numeric: tabular-nums;
	}
	.slot-pill strong, .phase-pill strong { color: var(--color-text); }
	.receipt {
		background: var(--color-surface-raised);
		border: 1px solid var(--color-rule);
		border-radius: var(--console-control-radius);
		padding: var(--space-2) var(--space-3);
		font-variant-numeric: tabular-nums;
	}
	.receipt dt { font-weight: var(--console-panel-title-weight); color: var(--color-text); }

	.band-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); min-inline-size: 0; }
	@media (max-width: 1023px) { .band-two { grid-template-columns: minmax(0, 1fr); } }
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
	.count {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--space-1) var(--space-2);
		font-variant-numeric: tabular-nums;
		font-size: var(--console-panel-title-size);
		font-weight: var(--console-panel-title-weight);
	}
	.count span { font-size: var(--console-small-size); font-weight: 400; color: var(--color-text-secondary); }
	.kpi-meta { color: var(--color-text-secondary); }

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
