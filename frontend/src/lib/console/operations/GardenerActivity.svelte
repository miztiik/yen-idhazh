<script lang="ts">
	/** How did Gardener perform across its daily shards, task queue, and Monthly/Yearly archive rollups? */
	import { getContext } from 'svelte';
	import type { TimeWindow } from '$lib/charts/viewport';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import { createDaySelection } from '$lib/console/sync-day-selection.svelte';
	import { rowsOf, unavailableDaysOf } from '$lib/console/voices/record';
	import { chartWaitText, chartWaitVisible, STATE_WORDS } from '$lib/console/waiting';
	import { dayMonth, longDate } from '$lib/format';
	import type { ChartConfig, ConsoleConfig, OperationsGardenerConfig } from '$lib/server/config';
	import GardenerDayReceipt from './GardenerDayReceipt.svelte';
	import GardenerHorizon from './GardenerHorizon.svelte';
	import GardenerMark from './GardenerMark.svelte';
	import {
		COARSE_PERIODS,
		compactActivity,
		gardenerWait,
		PERIOD_LABEL,
		periodLabel,
		writeInstant
	} from './gardener-activity';
	import {
		attemptTime,
		GARDENER_HELP_COPY,
		gardenerHoverFacts,
		gardenerOutcomes,
		gardenerReports,
		type GardenerDaySummary,
		type GardenerInspection
	} from './gardener-reports';
	import type { OperationReading, PackTracks } from './operation-reads.svelte';

	let {
		viewport,
		days,
		knobs,
		chart,
		gardenerConfig = { shards: 5, schedule_slots_utc_min: [40] },
		tracks,
		reading,
		retryingPacks,
		onRetryPacks
	}: {
		viewport: TimeWindow | null;
		days: number;
		knobs: ConsoleConfig;
		chart: Pick<ChartConfig, 'tick_density' | 'readout_max_share'>;
		gardenerConfig?: OperationsGardenerConfig;
		tracks: PackTracks;
		reading: OperationReading;
		retryingPacks: boolean;
		onRetryPacks: () => void;
	} = $props();

	const waitVisible = getContext<(() => boolean) | undefined>(chartWaitVisible) ?? (() => true);
	const selection = createDaySelection<GardenerInspection>({
		same: (a, b) => a.day === b.day && a.attempt === b.attempt
	});
	$effect(() => {
		void viewport?.start;
		void viewport?.end;
		selection.clear();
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
	const validPinned = $derived(selection.pinned !== null && view?.calendar.includes(selection.pinned.day)
		? selection.pinned : null);
	const parsedReports = $derived(gardenerReports(rowsOf(reading.answer)));
	const unavailableSet = $derived(
		new Set(view === null ? [] : unavailableDaysOf(reading.answer, view.calendar))
	);
	const taskState = $derived(reading.answer === 'pending' ? 'pending' : reading.answer.state);
	const taskUnavailable = $derived(taskState === 'unreachable' || taskState === 'missing');
	const outcomes = $derived(
		view === null
			? null
			: gardenerOutcomes(view.calendar, parsedReports.byDay, {
					expectedShards,
					unavailableDays: unavailableSet,
					answer: reading.answer,
					noReport:
						reading.answer === 'pending'
							? chartWaitText('reading')
							: taskUnavailable
								? 'Reports unavailable'
								: 'No task report'
				})
	);

	const restingDay = $derived.by(() => {
		if (view === null || outcomes === null) return viewport?.end ?? '';
		const newestReported = [...outcomes.summaries]
			.reverse()
			.find((summary) => !summary.unavailable && !summary.outside && summary.runs > 0);
		return newestReported?.day ?? view.calendar.at(-1) ?? '';
	});
	const inspection = $derived(selection.hovered !== null && view?.calendar.includes(selection.hovered.day)
		? selection.hovered : validPinned);
	const chosen = $derived(inspection?.day ?? restingDay);
	const pinnedRun = $derived(outcomes?.summaries.find(({ day }) => day === validPinned?.day)
		?.attempts.find(({ key }) => key === validPinned?.attempt));

	const notPacked = $derived([
		...new Set(COARSE_PERIODS.flatMap((period) => tracks[period]?.notPacked ?? []))
	]);
	const undated = $derived(
		COARSE_PERIODS.reduce((count, period) => count + (tracks[period]?.undated ?? 0), 0)
	);
	const errors = $derived(COARSE_PERIODS.flatMap((period) => tracks[period]?.issues ?? []));
	const coarseOmitted = $derived(COARSE_PERIODS.filter((period) => tracks[period]?.omitted));
	const waiting = $derived(gardenerWait(tracks, reading.answer, view));
	const pending = $derived(view === null || waiting.reserve);
	const panelLoading = $derived(pending || waiting.parts.length > 0);
	const readyPacks = $derived(
		COARSE_PERIODS.filter((period) => tracks[period] !== undefined).length
	);
	const waitingPacks = $derived(
		COARSE_PERIODS.filter((period) => tracks[period] === undefined)
	);
	const progressLine = $derived.by(() => {
		if (waiting.parts.length === 0) return null;
		if (pending) return `Waiting for ${waiting.parts.join(', ')}.`;
		if (waitingPacks.length > 0) {
			return `Checking packs (${readyPacks} of ${COARSE_PERIODS.length} ready): ${waiting.parts.join(', ')}...`;
		}
		return `${chartWaitText('reading')}: ${waiting.parts.join(', ')}...`;
	});

	$effect(() => {
		if (parsedReports.ignored || parsedReports.partial) {
			console.warn('[gardener] Some published task or recovery reports could not be read.');
		}
	});

	function dayDeltaText(summaries: readonly GardenerDaySummary[], at: number): string {
		if (at <= 0) return '';
		const current = summaries[at];
		const previous = summaries[at - 1];
		if (!current || !previous || current.unavailable || current.outside) return '';
		if (previous.unavailable || previous.outside || previous.runs === 0 || previous.live === 0) {
			return `vs ${dayMonth(previous.day)} (no prior reading)`;
		}
		if (current.runs === 0 || current.live === 0) return `vs ${dayMonth(previous.day)}`;
		const currPct = Math.round((current.exhausted / current.live) * 100);
		const prevPct = Math.round((previous.exhausted / previous.live) * 100);
		const diff = currPct - prevPct;
		return diff === 0
			? `No change vs ${dayMonth(previous.day)} (${prevPct}%)`
			: `${diff > 0 ? '+' : ''}${diff} pts vs ${dayMonth(previous.day)} (${prevPct}%)`;
	}
</script>

<Panel id="gardener-activity" title="Gardener" wide actionsOnTitle loading={panelLoading}>
	{#snippet titleHelp()}
		<ChartMethod label="How Gardener works">
			{#snippet children()}
				<p>
					Runs {scheduleLabel} across {expectedShards} parallel shards (0..{expectedShards - 1}) to compact raw
					ledgers into daily, monthly, and yearly packs and prune expired records.
				</p>
				<p>
					Completed (green) requires all configured shard reports and every active task to finish on every reported
					attempt. Hover an attempt or a day count to inspect; click to pin it. These task reports are not workflow conclusions.
				</p>
			{/snippet}
		</ChartMethod>
	{/snippet}

	{#snippet actions()}
		<div class="head-actions">
			{#if progressLine !== null && waitVisible()}
				<p class="pending-inline" data-gardener-pending>{progressLine}</p>
			{/if}
			{#if validPinned !== null}
				<PinChip label={pinnedRun
					? `${dayMonth(validPinned.day)} ${attemptTime(pinnedRun.endedAt, validPinned.day)}`
					: longDate(validPinned.day)} onClear={selection.clear} />
			{/if}
		</div>
	{/snippet}

	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="maintenance"
		data-readout-fetched
		data-panel-question="Did Gardener complete its shards and tasks, and when were coarse packs written?"
		data-model-rule-name="gardener-activity"
		data-model-rule="no"
		data-model-rule-none="The record shows dated maintenance runs and coarse pack milestones, not model settings."
		onkeydown={(event) => {
			if (event.key === 'Escape') selection.clear();
		}}
	>
		{#if taskState === 'missing' || taskState === 'unreachable'}
			<p class="note">Task reports: {STATE_WORDS[taskState]}</p>
		{/if}

		<div style:min-block-size={`${knobs.chart_height}px`}>
			<Reserved
				panelState={pending ? 'loading' : 'ready'}
				height={knobs.chart_height}
				width={knobs.chart_width}
				name="gardener-writes"
				label="Gardener shard completion, coarse pack writes, and task outcomes"
			>
				{#if view !== null && outcomes !== null}
					{@render content(view, outcomes)}
				{/if}
			</Reserved>
		</div>

		{#if parsedReports.partial || parsedReports.ignored}
			<p class="note">Task and recovery evidence is partial.</p>
		{/if}
		{#if notPacked.length > 0}
			<p class="note">No packed history available: {notPacked.join(', ')}.</p>
		{/if}
		{#if undated > 0}
			<p class="note">Write date not recorded for {undated} {undated === 1 ? 'pack' : 'packs'}.</p>
		{/if}
		{#if errors.length || coarseOmitted.length > 0}
			<details>
				<summary>Incomplete pack evidence</summary>
				<ul>
					{#each coarseOmitted as period (period)}
						<li>{PERIOD_LABEL[period]} packs exceed the read limit.</li>
					{/each}
					{#each errors as error (error.message)}
						<li>{error.message}</li>
					{/each}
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

{#snippet content(
	view: ReturnType<typeof compactActivity>,
	outcomes: ReturnType<typeof gardenerOutcomes>
)}
	{@const chosenIndex = Math.max(0, view.calendar.indexOf(chosen))}
	{@const sel = outcomes.summaries[chosenIndex] ?? outcomes.summaries[outcomes.summaries.length - 1]!}
	{@const delta = dayDeltaText(outcomes.summaries, chosenIndex)}
	{@const totals = outcomes.totals}
	{@const cleanPct = totals.readableDays > 0 ? Math.round((totals.cleanDays / totals.readableDays) * 100) : 0}
	{@const shownMonthly = view.monthly ?? view.latestMonthly}
	{@const shownYearly = view.yearly ?? view.latestYearly}
	{@const coarseByDay = new Map(
		view.calendar.map((day) => {
			const onDay = view.byDay.get(day) ?? [];
			const mWrites = onDay.filter((write) => write.period === 'monthly');
			const yWrites = onDay.filter((write) => write.period === 'yearly');
			return [
				day,
				{
					monthlyCount: mWrites.length,
					monthlyLabel: mWrites[0] ? periodLabel('monthly', mWrites[0].covers) : null,
					yearlyCount: yWrites.length,
					yearlyLabel: yWrites[0] ? periodLabel('yearly', yWrites[0].covers) : null
				}
			] as const;
		})
	)}
	{@const hoverFacts = gardenerHoverFacts(outcomes.summaries, coarseByDay)}

	<div class="gardener-stack">
		<div class="summary-strip" data-gardener-summary>
			<div class="summary-col">
				<div class="kpi-head">
					<span class="kpi-title">
						<ChartMethod label="About Tasks finished" text="Tasks finished">
							{#snippet children()}
								<strong>Tasks finished</strong>
								<p>{GARDENER_HELP_COPY.tasksFinished}</p>
							{/snippet}
						</ChartMethod>
					</span>
					<span class="kpi-scope">{longDate(chosen)}</span>
				</div>
				<div class="stat-main">
					<span class="stat-num">
						{#if sel.unavailable || sel.outside}
							&mdash;
						{:else if sel.runs === 0}
							0 / 0
						{:else}
							{sel.exhausted} / {sel.live}
						{/if}
					</span>
					<span class="status-pill" data-tone={sel.tone}>
						<GardenerMark kind={sel.state} size={9.5} />
						{sel.word}
					</span>
				</div>
				<p class="stat-sub">
					{#if sel.unavailable || sel.outside}
						{sel.detail}
					{:else}
						{sel.shardsReported} / {sel.expectedReports} shard reports{#if sel.runs > 1}{' '}&middot; {sel.runs} attempts{/if}{#if delta}{' '}&middot; {delta}{/if}
					{/if}
				</p>
			</div>

			<div class="summary-col">
				<div class="kpi-head">
					<span class="kpi-title">
						<ChartMethod label="About Clean daily runs" text="Clean daily runs">
							{#snippet children()}
								<strong>Clean daily runs</strong>
								<p>{GARDENER_HELP_COPY.cleanRuns}</p>
							{/snippet}
						</ChartMethod>
					</span>
					<span class="kpi-scope">{days}d window</span>
				</div>
				<div class="stat-main">
					<span class="stat-num">{totals.cleanDays} / {totals.readableDays}</span>
					<span
						class="status-pill"
						data-tone={totals.readableDays === 0 ? 'neutral' : totals.alertDays > 0 ? 'bad' : totals.partialDays > 0 ? 'warn' : 'good'}
					>
						{totals.readableDays === 0 ? 'No runs' : `${cleanPct}% clean`}
					</span>
				</div>
				<p class="stat-sub">
					{totals.partialDays} partial &middot; {totals.alertDays} failed or missing{#if totals.awaitingDays > 0}{' '}&middot; {totals.awaitingDays} awaiting{/if}{#if totals.unreadDays > 0}{' '}&middot; {totals.unreadDays} unread{/if}
				</p>
			</div>

			<div class="summary-col" data-monthly-write={shownMonthly ? '' : undefined}>
				<div class="kpi-head">
					<span class="kpi-title">
						<ChartMethod label="About Archive rollups" text="Archive rollups">
							{#snippet children()}
								<strong>Archive rollups</strong>
								<p>{GARDENER_HELP_COPY.archiveRollups}</p>
							{/snippet}
						</ChartMethod>
					</span>
					<span class="kpi-scope">Last written date</span>
				</div>
				<div class="rollup-list">
					<div class="rollup-line">
						<span class="rollup-kind">
							<GardenerMark kind="monthly" size={13} />
							<ChartMethod label="About Monthly" text="Monthly">
								{#snippet children()}
									<strong><GardenerMark kind="monthly" size={12} />Monthly rollup</strong>
									<p>{GARDENER_HELP_COPY.monthly}</p>
								{/snippet}
							</ChartMethod>
						</span>
						{#if shownMonthly}
							<span class="rollup-date">{longDate(writeInstant(shownMonthly).slice(0, 10))}</span>
							<span class="rollup-covers">({periodLabel('monthly', shownMonthly.covers)})</span>
						{:else}
							<span class="rollup-date none">None yet</span>
						{/if}
					</div>
					<div class="rollup-line">
						<span class="rollup-kind">
							<GardenerMark kind="yearly" size={13} />
							<ChartMethod label="About Yearly" text="Yearly">
								{#snippet children()}
									<strong><GardenerMark kind="yearly" size={12} />Yearly rollup</strong>
									<p>{GARDENER_HELP_COPY.yearly}</p>
								{/snippet}
							</ChartMethod>
						</span>
						{#if shownYearly}
							<span class="rollup-date">{longDate(writeInstant(shownYearly).slice(0, 10))}</span>
							<span class="rollup-covers">({periodLabel('yearly', shownYearly.covers)})</span>
						{:else}
							<span class="rollup-date none">None yet</span>
						{/if}
					</div>
				</div>
			</div>
		</div>

		<GardenerHorizon
			days={view.calendar}
			summaries={outcomes.summaries}
			{coarseByDay}
			{hoverFacts}
			{expectedShards}
			chosen={chosenIndex}
			{inspection}
			pinned={validPinned}
			name="gardener-writes"
			label="Gardener shard completion and task outcomes by day and attempt"
			width={knobs.chart_width}
			density={chart.tick_density}
			onHover={selection.hover}
			onPick={selection.pin}
			onClear={selection.clear}
		/>

		<GardenerDayReceipt
			summary={sel}
			previewAttempt={inspection?.attempt ?? null}
			pinnedAttempt={validPinned?.day === sel.day ? validPinned.attempt : null}
			onHoverAttempt={(key) => { selection.hover(key === null ? null : { day: sel.day, attempt: key }); }}
			onPickAttempt={(key) => { selection.pin({ day: sel.day, attempt: key }); }}
			dayWrites={view.byDay.get(sel.day) ?? []}
		/>
	</div>
{/snippet}

<style>
	.maintenance,
	.gardener-stack {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
		overflow-wrap: anywhere;
	}
	p {
		margin: 0;
	}
	.head-actions {
		display: inline-flex;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-2);
		min-block-size: 1.375rem;
	}
	.pending-inline {
		font-size: var(--console-small-size);
		color: var(--color-text-secondary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-inline-size: 26rem;
	}
	@media (max-width: 640px) {
		.pending-inline {
			max-inline-size: 11rem;
		}
	}
	.note,
	details {
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
	}

	.summary-strip {
		display: grid;
		grid-template-columns: 1.12fr 1fr 1.05fr;
		gap: 10px 20px;
		padding-block: 8px 10px;
		border-block-start: 1px solid var(--color-rule);
		border-block-end: 1px solid var(--color-rule);
	}
	.summary-col {
		display: grid;
		align-content: start;
		gap: 5px;
		min-inline-size: 0;
	}
	.summary-col + .summary-col {
		border-inline-start: 1px solid var(--color-rule);
		padding-inline-start: 18px;
	}
	@media (max-width: 720px) {
		.summary-strip {
			grid-template-columns: 1fr;
			gap: 10px;
		}
		.summary-col + .summary-col {
			border-inline-start: 0;
			border-block-start: 1px solid var(--color-rule);
			padding-inline-start: 0;
			padding-block-start: 8px;
		}
	}

	.kpi-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		block-size: 1.375rem;
	}
	.kpi-title {
		font-size: var(--console-small-size);
		font-weight: 500;
		color: var(--color-text-secondary);
		white-space: nowrap;
	}
	.kpi-scope {
		font-size: var(--console-small-size);
		color: var(--color-text-tertiary);
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}

	.stat-main {
		display: flex;
		align-items: center;
		flex-wrap: nowrap;
		gap: 9px;
		block-size: 1.75rem;
		min-inline-size: 0;
	}
	.stat-num {
		font-family: var(--font-data);
		font-size: 1.45rem;
		line-height: 1.05;
		font-weight: 500;
		letter-spacing: -0.015em;
		color: var(--color-text);
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.status-pill {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 3px 8px;
		border-radius: 999px;
		font-size: var(--console-small-size);
		font-weight: 500;
		line-height: 1;
		white-space: nowrap;
		flex: none;
	}
	.status-pill[data-tone='good'] {
		color: var(--headline-delta-good);
		background: var(--headline-delta-good-bg);
	}
	.status-pill[data-tone='warn'] {
		color: var(--color-text);
		background: color-mix(in srgb, var(--operation-partial) 22%, transparent);
	}
	.status-pill[data-tone='bad'] {
		color: var(--headline-delta-bad);
		background: var(--headline-delta-bad-bg);
	}
	.status-pill[data-tone='neutral'] {
		color: var(--color-text-secondary);
		background: var(--color-surface-sunken);
	}

	.stat-sub {
		font-size: var(--console-small-size);
		line-height: 1.3;
		block-size: 1.125rem;
		color: var(--color-text-secondary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		font-variant-numeric: tabular-nums;
	}

	.rollup-list {
		display: grid;
		gap: 4px;
		padding-block-start: 1px;
	}
	.rollup-line {
		display: flex;
		align-items: center;
		gap: 8px;
		block-size: 1.3125rem;
		font-size: var(--console-small-size);
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.rollup-kind {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		line-height: 1;
		min-inline-size: 4.5rem;
		color: var(--color-text-secondary);
	}
	.rollup-date {
		font-weight: 500;
		color: var(--color-text);
	}
	.rollup-date.none {
		color: var(--color-text-tertiary);
		font-weight: 400;
	}
	.rollup-covers {
		color: var(--color-text-tertiary);
	}

	summary {
		cursor: pointer;
	}
	button {
		text-decoration: underline;
	}
	ul {
		margin-block: var(--space-1);
		padding-inline-start: var(--space-4);
	}
</style>
