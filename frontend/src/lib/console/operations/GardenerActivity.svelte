<script lang="ts">
	/** Show retained pack writes and task outcomes under one UTC calendar. */
	import { getContext } from 'svelte';
	import DateTileGrid from '$lib/charts/d3/DateTileGrid.svelte';
	import type { TimeWindow } from '$lib/charts/viewport';
	import Panel from '$lib/components/Panel.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import { COMPACT_PERIODS } from '$lib/data/compact-index';
	import { chartWaitText, chartWaitVisible, STATE_WORDS } from '$lib/console/waiting';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import { longDate } from '$lib/format';
	import { compactActivity, gardenerWait, PERIOD_LABEL, periodLabel, utcTime, writeInstant } from './gardener-activity';
	import { GARDENER_OUTCOME_LABELS, GARDENER_REPORT_LABEL } from './gardener-reports';
	import type { OperationReading, PackTracks } from './operation-reads.svelte';
	import GardenerTaskReports from './GardenerTaskReports.svelte';

	let { viewport, days, knobs, chart, tracks, reading, retryingPacks, onRetryPacks }: {
		viewport: TimeWindow | null; days: number; knobs: ConsoleConfig;
		chart: Pick<ChartConfig, 'tick_density' | 'readout_max_share'>;
		tracks: PackTracks; reading: OperationReading; retryingPacks: boolean; onRetryPacks: () => void;
	} = $props();
	const waitVisible = getContext<(() => boolean) | undefined>(chartWaitVisible) ?? (() => true);
	let picked = $state<string | null>(null);
	const view = $derived(viewport === null ? null : compactActivity(tracks, viewport, days));
	const chosen = $derived(picked !== null && view?.calendar.includes(picked) ? picked : viewport?.end ?? '');
	const selected = $derived(view?.byDay.get(chosen) ?? []);
	const latest = $derived(selected[0] ?? (picked === null || picked !== chosen ? view?.latest ?? null : null));
	const limited = $derived(tracks.daily !== undefined && (tracks.daily.omitted || tracks.daily.days < days));
	const notPacked = $derived([...new Set(COMPACT_PERIODS.flatMap((period) => tracks[period]?.notPacked ?? []))]);
	const undated = $derived(COMPACT_PERIODS.reduce((count, period) => count + (tracks[period]?.undated ?? 0), 0));
	const errors = $derived(COMPACT_PERIODS.flatMap((period) => tracks[period]?.issues ?? []));
	const waiting = $derived(gardenerWait(tracks, reading.answer, view));
	const pending = $derived(view === null || waiting.reserve);
	const panelLoading = $derived(pending || waiting.parts.length > 0);
	const readyPacks = $derived(COMPACT_PERIODS.filter((period) => tracks[period] !== undefined).length);
	const waitingPacks = $derived(COMPACT_PERIODS.filter((period) => tracks[period] === undefined));
	const progressLine = $derived.by(() => {
		if (waiting.parts.length === 0) return null;
		if (pending) return `Waiting for ${waiting.parts.join(', ')}.`;
		if (waitingPacks.length > 0) {
			return `Checking packs (${readyPacks} of ${COMPACT_PERIODS.length} ready): ${waiting.parts.join(', ')}...`;
		}
		return `${chartWaitText('reading')}: ${waiting.parts.join(', ')}...`;
	});
	const taskState = $derived(reading.answer === 'pending' ? 'pending' : reading.answer.state);
</script>

<Panel id="gardener-activity" title="Gardener" wide loading={panelLoading}>
	<div class="maintenance" data-panel-question="Did Gardener report work, and when were packs written?"
		data-model-rule-name="gardener-activity" data-model-rule="no"
		data-model-rule-none="The record shows dated maintenance writes, not model settings.">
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
				name="gardener-writes" label="Gardener writes and reported task outcomes">
				{#if view !== null}{@render calendar(view)}{/if}
			</Reserved>
		</div>
		{#if limited}
			<p class="note" data-gardener-pack-limit>
				Daily pack evidence is partial:
				{tracks.daily?.omitted ? 'no pack files fit the browser read limit' :
					`packs for ${tracks.daily?.days} covered day${tracks.daily?.days === 1 ? '' : 's'} per ledger fit this ${days}-day window`}.
				The Task reports row is read separately.
			</p>
		{/if}
		{#if errors.length || COMPACT_PERIODS.some((period) => tracks[period]?.omitted)}
			<details>
				<summary>Incomplete pack evidence</summary>
				<ul>
					{#each COMPACT_PERIODS.filter((period) => tracks[period]?.omitted) as period (period)}
						<li>{PERIOD_LABEL[period]} exceed the read limit.</li>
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
		<div class="lead">
			{#if view.monthly}
				<p class="milestone" data-monthly-write>
					<span class="written" aria-hidden="true"></span>
					<strong>Latest monthly write:</strong> <time datetime={writeInstant(view.monthly)}>{utcTime(writeInstant(view.monthly))}</time>
					<span>{view.monthlyGroup.length} {view.monthlyGroup.length === 1 ? 'pack' : 'packs'} for {periodLabel('monthly', view.monthly.covers)}</span>
					{#if view.monthly.job === 'operator'}<span>Manual compaction</span>{/if}
				</p>
			{/if}
			{#if latest}
				<dl class="receipt" data-pack-receipt>
					<dt>{latest.ledger} <time datetime={writeInstant(latest)}>{utcTime(writeInstant(latest))}</time></dt>
					{#if latest.job === 'operator'}<dd>Manual compaction</dd>{/if}
					<dd>Covers {periodLabel(latest.period, latest.covers)}</dd>
					<dd>{latest.rows.toLocaleString('en')} rows
						{#if latest.inputs !== null} / {latest.inputs.toLocaleString('en')} input files{/if}
						/ {latest.bytes.toLocaleString('en')} bytes</dd>
				</dl>
			{/if}
		</div>
		<GardenerTaskReports calendar={view.calendar} day={chosen} {reading}>
			{#snippet plot({ lanes, activityNotes })}
				<DateTileGrid days={view.calendar} lanes={[...view.lanes, ...lanes]} {activityNotes} name="gardener-writes"
					label="Gardener writes and reported task outcomes by UTC day" chosen={view.calendar.indexOf(chosen)}
					onPick={(at) => { picked = view.calendar[at] ?? null; }} width={knobs.chart_width}
					density={chart.tick_density} maxShare={chart.readout_max_share} />
			{/snippet}
		</GardenerTaskReports>
		{#if notPacked.length > 0}
			<p class="note">No packed history available: {notPacked.join(', ')}.</p>
		{/if}
		{#if undated > 0}
			<p class="note">Write date not recorded for {undated} {undated === 1 ? 'pack' : 'packs'}.</p>
		{/if}
		<p class="note">
			<span class="legend"><i data-key="write"></i> Pack written</span>
			<span class="legend"><i data-key="reported" aria-hidden="true"></i> {GARDENER_REPORT_LABEL}</span>
			{#each Object.entries(GARDENER_OUTCOME_LABELS) as [key, label] (key)}
				<span class="legend"><i data-key={key} aria-hidden="true"></i> {label}</span>
			{/each}
		</p>
		<details class="pack-help">
			<summary>Pack write evidence</summary>
			<p>A green check marks the recorded write time of a retained pack, not a workflow result.</p>
			<p>Hatched means the check was incomplete; outlined means no write was found in the packs checked. Older daily packs can be merged or expire.</p>
		</details>
		{#if selected.length > 1}
			<details>
				<summary>Pack receipts for {longDate(chosen)} UTC</summary>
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
	.lead { display: flex; align-items: start; justify-content: space-between; flex-wrap: wrap; gap: var(--space-3); }
	p, dd, dl { margin: 0; }
	.note, .receipt, details { color: var(--color-text-secondary); font-size: var(--console-small-size); }
	.milestone { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); margin-block-start: var(--space-2); }
	.written { inline-size: var(--space-3); block-size: var(--space-3); background: var(--operation-written); }
	.legend { display: inline-flex; gap: var(--space-1); align-items: center; margin-inline-end: var(--space-3); }
	.legend i { inline-size: var(--space-2); block-size: var(--space-2); background: var(--operation-written); }
	.legend [data-key='reported'] { background: var(--chart-measure); }
	.legend [data-key='failed'] { background: var(--operation-failed); }
	.legend [data-key='deferred'] { background: var(--operation-deferred); clip-path: polygon(50% 0, 100% 100%, 0 100%); }
	.legend [data-key='limit'] { background: transparent; border: 1px solid var(--chart-axis); border-radius: var(--radius-full); }
	.legend [data-key='recovered'] { background: var(--operation-recovered); scale: .7; rotate: 45deg; }
	.receipt { background: var(--color-surface-raised); border: 1px solid var(--color-rule); border-radius: var(--console-control-radius); padding: var(--space-2) var(--space-3); }
	dt { font-weight: 600; color: var(--color-text); }
	summary { cursor: pointer; }
	.pack-help summary { padding-block: var(--console-control-padding-block); }
	.pack-help summary:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
	button { text-decoration: underline; }
	ul { margin-block: var(--space-1); padding-inline-start: var(--space-4); }
</style>
