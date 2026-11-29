<script lang="ts">
	/** Show every Pages publication run as dense daily status blocks on the shared UTC axis. */
	import StatusBlocks from '$lib/charts/d3/StatusBlocks.svelte';
	import { emptyState } from '$lib/charts/d3/empty';
	import { statusBlocks, type StatusBlockItem } from '$lib/charts/d3/statusBlocks';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartLabels } from '$lib/charts/label-context';
	import { daysInWindow, type TimeWindow } from '$lib/charts/viewport';
	import Panel from '$lib/components/Panel.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import { evidenceOf, rowsOf, stateOf } from '$lib/console/voices/record';
	import { clockUtc, longDate } from '$lib/format';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import { utcTime } from './gardener-activity';
	import type { OperationReading } from './operation-reads.svelte';
	import {
		pagesActivity,
		pagesOutcomeLabel,
		pagesReasonLabel,
		parsePagesRuns
	} from './pages-publication';
	import type { OperationsBlockRules } from './status-block-rules';

	let { viewport, days, knobs, chart, rules, reading }: {
		viewport: TimeWindow | null;
		days: number;
		knobs: ConsoleConfig;
		chart: Pick<ChartConfig, 'tick_density' | 'readout_max_share'>;
		rules: OperationsBlockRules;
		reading: OperationReading;
	} = $props();

	const labels = useChartLabels();
	let measured = $state<number | null>(null);
	let picked = $state<string | null>(null);
	let hovered = $state<StatusBlockItem | null>(null);

	const calendar = $derived(viewport === null ? [] : daysInWindow(viewport));
	const parsed = $derived(parsePagesRuns(rowsOf(reading.answer)));
	const lostDays = $derived(
		reading.answer !== 'pending' && 'lostDays' in reading.answer ? reading.answer.lostDays : []
	);
	const panelState = $derived(viewport === null ? 'loading' : stateOf(reading.answer));
	const readable = $derived(panelState === 'ready' || panelState === 'quiet');
	const notes = $derived(evidenceOf(reading.answer, reading.range));
	const activity = $derived(pagesActivity(parsed.byDay, calendar, lostDays, hovered));
	const plotWidth = $derived(chartWidth(measured, knobs.chart_width));
	const geometry = $derived(
		!readable || activity.totals.total === 0
			? null
			: statusBlocks(activity.days, {
				width: plotWidth,
				boxMaxPx: rules.boxMaxPx,
				boxMinPx: rules.boxMinPx,
				microBoxMinPx: rules.microBoxMinPx,
				maxSubCols: rules.maxSubCols,
				minBlockSlotPx: rules.minBlockSlotPx,
				maxPlotHeightPx: rules.maxPlotHeightPx,
				minPlotHeightPx: rules.minPlotHeightPx,
				topPadPx: rules.topPadPx,
				axisBandPx: rules.axisBandPx,
				sliderBelowSlotPx: rules.sliderBelowSlotPx,
				density: chart.tick_density,
				labels: labels()
			})
	);
	const empty = $derived(
		panelState === 'missing'
			? emptyState('missing', 'Pages publication runs have not been packed yet.')
			: panelState === 'unreachable'
				? emptyState('unreachable', 'Pages publication runs did not arrive.')
				: emptyState('quiet', `No Pages publication runs were recorded in these ${days} days.`)
	);
	const chosen = $derived(
		picked !== null && calendar.includes(picked) ? picked : calendar.at(-1) ?? ''
	);
	const chosenRuns = $derived([...(parsed.byDay.get(chosen) ?? [])].reverse());

	$effect(() => {
		if (parsed.ignored) {
			console.warn(`[operations] ${parsed.ignored} invalid Pages publication rows were skipped.`);
		}
	});
</script>

<Panel id="pages-publication" title="Pages publication" note="Site builds and deploys by UTC day" wide>
	<div
		class="pages-panel"
		data-readout-fetched
		data-panel-question="When did the site publish, skip, cancel or fail?"
		data-model-rule-name="pages-publication"
		data-model-rule="no"
		data-model-rule-none="These are workflow publication outcomes, not model setting changes."
	>
		<div use:observeWidth={(next) => (measured = next)} style:min-block-size={`${knobs.chart_height}px`}>
			<Reserved
				{panelState}
				height={knobs.chart_height}
				width={knobs.chart_width}
				name="pages-publication"
				label="Pages publication"
				record={!readable}
			>
				{#if readable}
					<div class="lead">
						<p class="milestone" data-latest-deploy>
							<span class="swatch deployed" aria-hidden="true"></span>
							{#if activity.latestDeploy}
								<strong>Latest deploy:</strong>
								<time datetime={activity.latestDeploy.recordedAt}>{utcTime(activity.latestDeploy.recordedAt)}</time>
							{:else}
								<strong>Latest deploy:</strong> None in these {days} days.
							{/if}
						</p>
						<dl class="receipt" data-pages-totals>
							<dt>{activity.totals.deployed.toLocaleString('en')} deployed / {activity.totals.total.toLocaleString('en')} {activity.totals.total === 1 ? 'run' : 'runs'} ({days}d)</dt>
							<dd>
								{activity.totals.skipped.toLocaleString('en')} skipped
								/ {activity.totals.cancelled.toLocaleString('en')} cancelled
								/ {activity.totals.failed.toLocaleString('en')} failed
							</dd>
						</dl>
					</div>

					<StatusBlocks
						{geometry}
						{empty}
						name="pages-publication"
						label="Pages publication outcomes by UTC day"
						width={plotWidth}
						height={knobs.chart_height}
						readout={activity.readout}
						readoutMaxShare={chart.readout_max_share}
						chosen={Math.max(0, calendar.indexOf(chosen))}
						onPick={(at) => { picked = calendar[at] ?? null; }}
						onHoverItem={(item) => { hovered = item; }}
					/>

					<p class="key">
						<span><i class="deployed"></i> Deployed</span>
						<span><i class="skipped"></i> Skipped (gate)</span>
						<span><i class="cancelled"></i> Cancelled</span>
						<span><i class="failed"></i> Failed</span>
						{#if activity.hasUnavailable}
							<span><i class="unavailable"></i> Evidence unavailable</span>
						{/if}
					</p>

					{#if chosenRuns.length > 0}
						<details>
							<summary>Runs on {longDate(chosen)} UTC ({chosenRuns.length})</summary>
							<ul>
								{#each chosenRuns as run (run.id)}
									<li>
										<time datetime={run.recordedAt}>{clockUtc(run.recordedAt)}</time>
										/ {pagesOutcomeLabel(run.outcome)}
										{#if run.bucket === 'skipped'} / {pagesReasonLabel(run.reason)}{/if}
										/ {run.trigger.replaceAll('_', ' ')}
									</li>
								{/each}
							</ul>
						</details>
					{/if}
				{/if}
				{#if parsed.ignored}<p class="note">Some Pages publication rows could not be read.</p>{/if}
				{#each notes as note (note)}<p class="note">{note}</p>{/each}
			</Reserved>
		</div>
	</div>
</Panel>

<style>
	.pages-panel {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-2);
		overflow-wrap: anywhere;
	}
	.lead {
		display: flex;
		align-items: start;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--space-3);
		margin-block-end: var(--space-2);
	}
	p, dd, dl { margin: 0; }
	.note, .key, .receipt, details {
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
	}
	.milestone {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin-block-start: var(--space-1);
	}
	.swatch {
		inline-size: var(--space-3);
		block-size: var(--space-3);
	}
	.receipt {
		background: var(--color-surface-raised);
		border: 1px solid var(--color-rule);
		border-radius: var(--console-control-radius);
		padding: var(--space-2) var(--space-3);
		font-variant-numeric: tabular-nums;
	}
	dt {
		font-weight: 600;
		color: var(--color-text);
	}
	.key {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-3);
		margin-block: var(--space-1);
	}
	.key span {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}
	.key i {
		inline-size: var(--space-2);
		block-size: var(--space-2);
		box-sizing: border-box;
	}
	.deployed {
		background: var(--operation-written);
	}
	.skipped {
		background: transparent;
		border: 1px solid var(--chart-axis);
	}
	.cancelled {
		background: var(--operation-deferred);
		background-image: repeating-linear-gradient(90deg, transparent 0 2px, var(--color-surface) 2px 3px);
	}
	.failed {
		background: var(--operation-failed);
		background-image: repeating-linear-gradient(45deg, transparent 0 3px, var(--color-surface) 3px 4px);
	}
	.unavailable {
		border: 1px solid var(--chart-grid);
		background: repeating-linear-gradient(135deg, transparent 0 2px, var(--chart-8) 2px 3px);
	}
	summary { cursor: pointer; }
	ul {
		margin-block: var(--space-1);
		padding-inline-start: var(--space-4);
		font-variant-numeric: tabular-nums;
	}
</style>
