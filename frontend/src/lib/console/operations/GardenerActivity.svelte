<script lang="ts">
	/** Show daily Gardener shard completion, coarse Monthly/Yearly milestones, and task outcomes under one UTC calendar. */
	import { getContext } from 'svelte';
	import DateTileGrid from '$lib/charts/d3/DateTileGrid.svelte';
	import type { TimeWindow } from '$lib/charts/viewport';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import { COMPACT_PERIODS } from '$lib/data/compact-index';
	import { chartWaitText, chartWaitVisible, STATE_WORDS } from '$lib/console/waiting';
	import type { ChartConfig, ConsoleConfig, OperationsGardenerConfig } from '$lib/server/config';
	import { dayMonth, longDate } from '$lib/format';
	import { COARSE_PERIODS, compactActivity, gardenerWait, PERIOD_LABEL, periodLabel, utcTime, writeInstant } from './gardener-activity';
	import type { GardenerDaySummary } from './gardener-reports';
	import type { OperationReading, PackTracks } from './operation-reads.svelte';
	import GardenerTaskReports from './GardenerTaskReports.svelte';

	let {
		viewport, days, knobs, chart, gardenerConfig = { shards: 5, schedule_slots_utc_min: [40] },
		tracks, reading, retryingPacks, onRetryPacks
	}: {
		viewport: TimeWindow | null; days: number; knobs: ConsoleConfig;
		chart: Pick<ChartConfig, 'tick_density' | 'readout_max_share'>;
		gardenerConfig?: OperationsGardenerConfig;
		tracks: PackTracks; reading: OperationReading; retryingPacks: boolean; onRetryPacks: () => void;
	} = $props();
	const waitVisible = getContext<(() => boolean) | undefined>(chartWaitVisible) ?? (() => true);
	let pinned = $state<string | null>(null);
	let hovered = $state<string | null>(null);
	$effect(() => {
		void viewport?.start;
		void viewport?.end;
		pinned = null;
		hovered = null;
	});

	const expectedShards = $derived(gardenerConfig.shards);
	const scheduleLabel = $derived.by(() => {
		const [slot] = gardenerConfig.schedule_slots_utc_min;
		if (slot === undefined) return 'daily';
		const hh = String(Math.floor(slot / 60)).padStart(2, '0');
		const mm = String(slot % 60).padStart(2, '0');
		return `daily at ${hh}:${mm} UTC`;
	});
	const view = $derived(viewport === null ? null : compactActivity(tracks, viewport, days));
	const validPinned = $derived(pinned !== null && view?.calendar.includes(pinned) ? pinned : null);
	const chosen = $derived(
		hovered !== null && view?.calendar.includes(hovered)
			? hovered
			: validPinned ?? viewport?.end ?? ''
	);
	const selected = $derived(view?.byDay.get(chosen) ?? []);
	const notPacked = $derived([...new Set(COARSE_PERIODS.flatMap((period) => tracks[period]?.notPacked ?? []))]);
	const undated = $derived(COARSE_PERIODS.reduce((count, period) => count + (tracks[period]?.undated ?? 0), 0));
	const errors = $derived(COMPACT_PERIODS.flatMap((period) => tracks[period]?.issues ?? []));
	const coarseOmitted = $derived(COARSE_PERIODS.filter((period) => tracks[period]?.omitted));
	const waiting = $derived(gardenerWait(tracks, reading.answer, view));
	const pending = $derived(view === null || waiting.reserve);
	const panelLoading = $derived(pending || waiting.parts.length > 0);
	const readyPacks = $derived(COARSE_PERIODS.filter((period) => tracks[period] !== undefined).length);
	const waitingPacks = $derived(COARSE_PERIODS.filter((period) => tracks[period] === undefined));
	const progressLine = $derived.by(() => {
		if (waiting.parts.length === 0) return null;
		if (pending) return `Waiting for ${waiting.parts.join(', ')}.`;
		if (waitingPacks.length > 0) {
			return `Checking packs (${readyPacks} of ${COARSE_PERIODS.length} ready): ${waiting.parts.join(', ')}...`;
		}
		return `${chartWaitText('reading')}: ${waiting.parts.join(', ')}...`;
	});
	const taskState = $derived(reading.answer === 'pending' ? 'pending' : reading.answer.state);

	function dayDeltaText(summaries: readonly GardenerDaySummary[], at: number): string {
		if (at <= 0) return '';
		const current = summaries[at];
		const previous = summaries[at - 1];
		if (!current || !previous || current.unavailable || current.outside) return '';
		if (previous.unavailable || previous.outside || previous.runs === 0 || previous.live === 0) {
			return `vs ${dayMonth(previous.day)} (no reading)`;
		}
		if (current.runs === 0 || current.live === 0) return `vs ${dayMonth(previous.day)}`;
		const currPct = Math.round((current.exhausted / current.live) * 100);
		const prevPct = Math.round((previous.exhausted / previous.live) * 100);
		const diff = currPct - prevPct;
		return diff === 0
			? `Flat vs ${dayMonth(previous.day)} (${prevPct}%)`
			: `${diff > 0 ? '+' : ''}${diff} pts vs ${dayMonth(previous.day)} (${prevPct}%)`;
	}
</script>

<Panel id="gardener-activity" title="Gardener" wide loading={panelLoading}>
	{#snippet titleHelp()}
		<ChartMethod label="How Gardener works">
			{#snippet children()}
				<p>
					Runs {scheduleLabel} across {expectedShards} parallel shards (0..{expectedShards - 1}) to compact raw
					ledgers into daily, monthly, and yearly packs and prune expired records.
				</p>
				<p>
					Completed (green) requires all {expectedShards} shards and 100% of active tasks to finish. Click any
					day column to pin it while hovering other days to compare.
				</p>
			{/snippet}
		</ChartMethod>
	{/snippet}

	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="maintenance" data-panel-question="Did Gardener complete its shards and tasks, and when were coarse packs written?"
		data-model-rule-name="gardener-activity" data-model-rule="no"
		data-model-rule-none="The record shows dated maintenance runs and coarse pack milestones, not model settings."
		onkeydown={(event) => { if (event.key === 'Escape' && pinned !== null) pinned = null; }}>
		<div class="steady-slot gardener-status" data-steady-slot>
			{#if progressLine !== null && waitVisible()}
				<p class="note" data-gardener-pending>{progressLine}</p>
			{/if}
		</div>
		{#if taskState === 'missing' || taskState === 'unreachable'}
			<p class="note">Task reports: {STATE_WORDS[taskState]}</p>
		{/if}
		<div style:min-block-size={`${knobs.chart_height}px`}>
			<Reserved panelState={pending ? 'loading' : 'ready'} height={knobs.chart_height} width={knobs.chart_width}
				name="gardener-writes" label="Gardener shard completion, coarse pack writes, and task outcomes">
				{#if view !== null}{@render calendar(view)}{/if}
			</Reserved>
		</div>
		{#if errors.length || coarseOmitted.length > 0}
			<details>
				<summary>Incomplete pack evidence</summary>
				<ul>
					{#each coarseOmitted as period (period)}
						<li>{PERIOD_LABEL[period]} packs exceed the read limit.</li>
					{/each}
					{#each errors as error (error.message)}<li>{error.message}</li>{/each}
				</ul>
				{#if errors.some((error) => error.retryable)}
					<button type="button" disabled={retryingPacks} onclick={onRetryPacks}>
						{retryingPacks ? 'Checking packs...' : 'Retry pack check'}
					</button>
				{/if}
			</details>
		{/if}
	</div>
</Panel>

{#snippet calendar(view: ReturnType<typeof compactActivity>)}
	<GardenerTaskReports calendar={view.calendar} day={chosen} {expectedShards} {reading}>
		{#snippet plot(outcomes)}
			{@const chosenIndex = Math.max(0, view.calendar.indexOf(chosen))}
			{@const pinnedIndex = validPinned === null ? null : view.calendar.indexOf(validPinned)}
			{@const sel = outcomes.summaries[chosenIndex]}
			{@const delta = dayDeltaText(outcomes.summaries, chosenIndex)}
			{@const totals = outcomes.totals}
			{@const cleanPct = totals.readableDays > 0 ? Math.round((totals.cleanDays / totals.readableDays) * 100) : 0}
			{@const shownMonthly = view.monthly ?? view.latestMonthly}
			{@const shownMonthlyGroup = view.monthly ? view.monthlyGroup : view.latestMonthlyGroup}
			{@const shownYearly = view.yearly ?? view.latestYearly}
			{@const shownYearlyGroup = view.yearly ? view.yearlyGroup : view.latestYearlyGroup}

			<div class="summary-strip" data-gardener-summary>
				<div class="summary-col">
					<div class="stat-eyebrow">
						<span>
							{#if hovered !== null && hovered !== validPinned}
								Inspecting {dayMonth(chosen)} UTC
							{:else if validPinned !== null}
								Pinned day
							{:else}
								Latest &middot; {dayMonth(chosen)} UTC
							{/if}
						</span>
						{#if validPinned !== null}
							<PinChip label={dayMonth(validPinned)} onClear={() => { pinned = null; }} />
						{/if}
					</div>
					<div class="stat-main">
						<span class="stat-num">
							{#if !sel || sel.unavailable || sel.outside}
								-
							{:else if sel.runs === 0}
								0 / 0
							{:else}
								{sel.exhausted} / {sel.live}
							{/if}
						</span>
						<span class="stat-unit">tasks</span>
						{#if sel}
							<span class="status-pill" data-tone={sel.tone}>{sel.word}</span>
						{/if}
					</div>
					<p class="stat-sub">
						{#if !sel || sel.unavailable}
							Telemetry unread
						{:else if sel.outside}
							{sel.detail}
						{:else}
							{sel.shardsReported}/{sel.expectedShards} shards reported{#if delta} &middot; {delta}{/if}
						{/if}
					</p>
				</div>

				<div class="summary-col">
					<div class="stat-eyebrow"><span>Clean daily runs ({days}d window)</span></div>
					<div class="stat-main">
						<span class="stat-num">{totals.cleanDays} / {totals.readableDays}</span>
						<span class="status-pill" data-tone={totals.readableDays === 0 ? 'neutral' : totals.alertDays > 0 ? 'bad' : totals.partialDays > 0 ? 'warn' : 'good'}>
							{totals.readableDays === 0 ? 'No runs in window' : totals.alertDays > 0 ? `${totals.alertDays} need attention` : `${cleanPct}% clean`}
						</span>
					</div>
					<p class="stat-sub">
						{totals.partialDays} partial &middot; {totals.alertDays} failed or missing{#if totals.unreadDays > 0} &middot; {totals.unreadDays} unread{/if}
					</p>
				</div>

				<div class="summary-col" data-monthly-write={shownMonthly ? '' : undefined}>
					<div class="stat-eyebrow"><span>Monthly &amp; yearly compaction</span></div>
					{#if shownMonthly}
						<div class="stat-main">
							<span class="stat-num">{periodLabel('monthly', shownMonthly.covers)}</span>
							<span class="status-pill" data-tone="good">
								{shownMonthlyGroup.length} monthly {shownMonthlyGroup.length === 1 ? 'pack' : 'packs'}
							</span>
						</div>
						<p class="stat-sub">
							Latest monthly write <time datetime={writeInstant(shownMonthly)}>{utcTime(writeInstant(shownMonthly))}</time>
							{#if shownMonthly.job === 'operator'}&middot; Manual compaction{/if}
							&middot; Yearly: {shownYearly ? `${shownYearlyGroup.length} (${shownYearly.covers})` : 'none due yet'}
						</p>
					{:else}
						<div class="stat-main">
							<span class="stat-num">None yet</span>
							<span class="status-pill" data-tone="neutral">0 packs</span>
						</div>
						<p class="stat-sub">
							Yearly: {shownYearly ? `${shownYearlyGroup.length} (${shownYearly.covers})` : 'none due yet'}
						</p>
					{/if}
				</div>
			</div>

			<DateTileGrid
				days={view.calendar}
				shards={outcomes.shardRow}
				lanes={[outcomes.dailyLane, ...view.lanes, ...outcomes.outcomeLanes]}
				extraSeries={outcomes.extraSeries}
				activityNotes={outcomes.activityNotes}
				name="gardener-writes"
				label="Gardener shard completion, coarse pack writes, and reported task outcomes by UTC day"
				chosen={chosenIndex}
				pinned={pinnedIndex}
				onHoverDay={(next) => { hovered = next; }}
				onPick={(at) => {
					const target = view.calendar[at] ?? null;
					pinned = target !== null && pinned === target ? null : target;
				}}
				width={knobs.chart_width}
				density={chart.tick_density}
				maxShare={chart.readout_max_share}
			/>

			<p class="legend-row" aria-label="Gardener status key">
				<span class="legend"><i data-key="complete" aria-hidden="true"></i> Completed (solid)</span>
				<span class="legend"><i data-key="partial" aria-hidden="true"></i> Partial</span>
				<span class="legend"><i data-key="failed" aria-hidden="true"></i> Task failed (45&deg; stripe)</span>
				<span class="legend"><i data-key="no-run" aria-hidden="true"></i> No run / missing shard</span>
				<span class="legend"><i data-key="deferred" aria-hidden="true"></i> Deferred (90&deg; stripe)</span>
				<span class="legend">
					<i data-key="limit" aria-hidden="true">
						<svg viewBox="0 0 12 12" aria-hidden="true">
							<circle cx="6" cy="6" r="4.6" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-dasharray="10.8 3.65" transform="rotate(-45 6 6)" />
						</svg>
					</i>
					Limit reached
				</span>
				<span class="legend"><i data-key="recovered" aria-hidden="true"></i> Recovery</span>
				<span class="legend"><i data-key="unavailable" aria-hidden="true"></i> Unavailable (135&deg; hatch)</span>
			</p>
		{/snippet}
	</GardenerTaskReports>
	{#if notPacked.length > 0}
		<p class="note">No packed history available: {notPacked.join(', ')}.</p>
	{/if}
	{#if undated > 0}
		<p class="note">Write date not recorded for {undated} {undated === 1 ? 'pack' : 'packs'}.</p>
	{/if}
	{#if selected.length > 0}
		<details>
			<summary>Coarse pack receipts for {longDate(chosen)} UTC ({selected.length})</summary>
			<ul>
				{#each selected as pack (`${pack.ledger}/${pack.period}/${pack.covers}`)}
					<li>{pack.ledger} / {PERIOD_LABEL[pack.period]} / Covers {periodLabel(pack.period, pack.covers)}
						/ <time datetime={writeInstant(pack)}>{utcTime(writeInstant(pack))}</time>
						{#if pack.job === 'operator'} / Manual compaction{/if}
						/ {pack.rows.toLocaleString('en')} rows
						{#if pack.inputs !== null} / {pack.inputs.toLocaleString('en')} input files{/if}
						/ {pack.bytes.toLocaleString('en')} bytes</li>
				{/each}
			</ul>
		</details>
	{/if}
{/snippet}

<style>
	.maintenance { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); overflow-wrap: anywhere; }
	.gardener-status { min-inline-size: 0; }
	.gardener-status .note { overflow: hidden; text-overflow: ellipsis; }
	p { margin: 0; }
	.note, details { color: var(--color-text-secondary); font-size: var(--console-small-size); }

	.summary-strip {
		display: grid;
		grid-template-columns: 1.15fr 1fr 1fr;
		gap: var(--space-3) var(--space-4);
		padding-block: var(--space-1) var(--space-2);
		border-block-start: 1px solid var(--color-rule);
		border-block-end: 1px solid var(--color-rule);
	}
	.summary-col { display: grid; align-content: start; gap: 3px; min-inline-size: 0; }
	.summary-col + .summary-col {
		border-inline-start: 1px solid var(--color-rule);
		padding-inline-start: var(--space-4);
	}
	@media (max-width: 720px) {
		.summary-strip { grid-template-columns: 1fr; gap: var(--space-2); }
		.summary-col + .summary-col {
			border-inline-start: 0;
			border-block-start: 1px solid var(--color-rule);
			padding-inline-start: 0;
			padding-block-start: var(--space-2);
		}
	}

	.stat-eyebrow {
		display: flex; align-items: center; gap: var(--space-2);
		min-block-size: 1.35rem;
		font-size: var(--console-small-size);
		color: var(--color-text-tertiary);
	}
	.stat-main { display: flex; align-items: baseline; flex-wrap: wrap; gap: var(--space-2); }
	.stat-num {
		font-family: var(--font-data);
		font-variant-numeric: tabular-nums;
		font-size: 1.4rem;
		line-height: 1.05;
		font-weight: 500;
		letter-spacing: -0.02em;
		color: var(--color-text);
	}
	.stat-unit { font-size: var(--console-small-size); color: var(--color-text-secondary); }
	.stat-sub {
		font-size: var(--console-small-size);
		color: var(--color-text-secondary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	@media (max-width: 720px) {
		.stat-sub { white-space: normal; }
	}

	.status-pill {
		display: inline-flex; align-items: center;
		padding: 2px 8px;
		border-radius: var(--radius-full);
		font-size: var(--console-small-size);
		font-weight: 500;
		line-height: 1.2;
	}
	.status-pill[data-tone='good'] {
		color: var(--headline-delta-good, var(--movement-good));
		background: var(--headline-delta-good-bg, color-mix(in srgb, var(--operation-written) 14%, transparent));
	}
	.status-pill[data-tone='warn'] {
		color: var(--color-text);
		background: color-mix(in srgb, var(--operation-partial) 22%, transparent);
	}
	.status-pill[data-tone='bad'] {
		color: var(--headline-delta-bad, var(--movement-bad));
		background: var(--headline-delta-bad-bg, color-mix(in srgb, var(--operation-failed) 14%, transparent));
	}
	.status-pill[data-tone='neutral'] {
		color: var(--color-text-secondary);
		background: var(--console-sub-active-bg, var(--tint-neutral));
	}

	.legend-row {
		display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3);
		color: var(--color-text-secondary); font-size: var(--console-small-size);
	}
	.legend { display: inline-flex; gap: 5px; align-items: center; }
	.legend i {
		inline-size: 9px; block-size: 9px; box-sizing: border-box;
		display: inline-flex; align-items: center; justify-content: center; flex: none;
	}
	.legend [data-key='complete'] { background: var(--operation-written); }
	.legend [data-key='partial'] { background: var(--operation-partial); }
	.legend [data-key='failed'] {
		background-color: var(--operation-failed);
		background-image: repeating-linear-gradient(45deg, transparent 0 2px, var(--color-surface) 2px 3px);
	}
	.legend [data-key='no-run'] { border: 1.5px solid var(--operation-no-run); }
	.legend [data-key='deferred'] {
		background-color: var(--operation-deferred);
		background-image: repeating-linear-gradient(90deg, transparent 0 2px, color-mix(in srgb, var(--color-surface) 35%, transparent) 2px 3px);
		clip-path: polygon(50% 6%, 96% 94%, 4% 94%);
	}
	.legend [data-key='limit'] { color: var(--operation-limit); }
	.legend [data-key='limit'] svg { inline-size: 100%; block-size: 100%; display: block; overflow: visible; }
	.legend [data-key='recovered'] { background: var(--operation-recovered); scale: .76; rotate: 45deg; }
	.legend [data-key='unavailable'] {
		border: 1px solid var(--chart-grid);
		background: repeating-linear-gradient(135deg, transparent 0 2px, var(--color-rule-strong) 2px 3px);
	}

	summary { cursor: pointer; }
	button { text-decoration: underline; }
	ul { margin-block: var(--space-1); padding-inline-start: var(--space-4); }
</style>
