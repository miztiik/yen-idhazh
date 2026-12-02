<script lang="ts">
	/** Compare parked waits by run, then open the recorded articles behind a column. */
	import RunSeries from '$lib/charts/d3/RunSeries.svelte';
	import { emptyState } from '$lib/charts/d3/empty';
	import { runSeries } from '$lib/charts/d3/runSeries';
	import { chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import type { Row } from '$lib/data/ledger';
	import { shortDate } from '$lib/format';
	import { MAX_SIGNIFICANT_DIGITS, numberFormatter } from '$lib/number-format';
	import type { ChartConfig } from '$lib/server/config';
	import QueueWaitDetails from './QueueWaitDetails.svelte';
	import { queueWaitHistory, type QueueWaitRun } from './queue-wait';

	let { rows, chart }: { rows: readonly Row[]; chart: ChartConfig } = $props();
	let width = $state<number | null>(null);
	let picked = $state<number | null>(null);
	const runs = $derived(queueWaitHistory(rows));
	const inspected = $derived(picked === null ? null : runs[picked] ?? null);
	const longest = $derived(runs.reduce<QueueWaitRun | null>((best, run) =>
		run.stats !== null && (best?.stats == null || run.stats.maxMs >= best.stats.maxMs) ? run : best, null));
	const frame = useChartFrame(() => chart);
	const box = $derived(frame(chartWidth(width, chart.width_px), chart.height_px));
	const format = $derived(numberFormatter({ ...chart.number_format, significant_digits: MAX_SIGNIFICANT_DIGITS }));
	const count = (value: number) => format(value, { exact: true });
	const runLabel = (run: QueueWaitRun) => `${shortDate(run.date)} UTC | run ${run.runId.slice(run.date.length + 1)}`;
	/** The recorded clocks have millisecond resolution. */
	const MS_PER_SECOND = 1000;
	const duration = (s: number) => `${format(Math.round(s * MS_PER_SECOND) / MS_PER_SECOND, { si: false })} s`;
	function readings(key: 'medianMs' | 'p95Ms' | 'maxMs') {
		return runs.map(({ stats }) => stats === null ? null : stats[key] / MS_PER_SECOND);
	}
	const geometry = $derived(runSeries(
		runs.map((run) => ({
			runId: run.runId, date: run.date, label: runLabel(run),
			events: [{ label: 'Wait coverage', value: `${count(run.measured)} of ${count(run.recorded)} articles measured`, swatch: null }]
		})),
		[
			{ label: 'Median', token: '--color-text-tertiary', mark: 'tick-left', dashed: false, values: readings('medianMs'), format: duration },
			{ label: '95th percentile', token: '--color-text-secondary', mark: 'tick-right', dashed: false, values: readings('p95Ms'), format: duration },
			{ label: 'Longest recorded wait', token: '--chart-measure', mark: 'dot', dashed: false, values: readings('maxMs'), format: duration }
		],
		{ frame: box, density: chart.tick_density, valueTicks: chart.tick_density, number_format: chart.number_format,
			rule: { declined: 'This panel isolates recorded queue waits, not the effect of model settings.' },
			notMeasured: 'No waits measured in this run.', keepUnmeasured: true }
	));
</script>

<div data-panel-question="what is broken">
	{#if longest?.stats}
		<p class="lede" data-lede>Longest in this window: {duration(longest.stats.maxMs / MS_PER_SECOND)}.</p>
	{/if}
	<p data-comparison="Parked wait across recorded runs">
		One column per run, in run sequence rather than elapsed time.
		{#if longest?.stats}The dot marks each run's longest wait; the left tick is the median and the right tick is the 95th percentile.{/if}
		Waits are in seconds and exclude the article's own fetch, extraction and analysis.
	</p>
	<div class="plot" use:observeWidth={(px) => (width = px)}>
		<RunSeries {geometry} {picked} onPick={(index) => (picked = index)}
			empty={emptyState('quiet', 'No articles were recorded in this window.')}
			name="queue-wait" label="Parked queue wait in seconds, one column per run in UTC run sequence"
			width={box.width} height={box.height} readoutMaxShare={chart.readout_max_share} />
	</div>
	{#if runs.length > 0}
		<div class="inspect">
			<label>Inspect run
				<select bind:value={picked}>
					<option value={null} disabled>Choose a run</option>
					{#each runs as run, index (run.runId)}<option value={index}>{runLabel(run)}</option>{/each}
				</select>
			</label>
			{#if inspected !== null}
				{#key inspected.runId}
					<QueueWaitDetails run={inspected} {count} wait={(ms) => duration(ms / MS_PER_SECOND)} />
				{/key}
			{/if}
		</div>
	{/if}
</div>

<style>
	.lede { font-size: var(--console-page-title-size); line-height: var(--console-page-title-leading); font-weight: var(--console-page-title-weight); }
	.plot { margin-block-start: var(--space-3); }
	.inspect { border-block-start: 1px solid var(--color-rule); padding-block-start: var(--space-3); margin-block-start: var(--space-3); }
	label { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); font-size: var(--console-small-size); }
	select {
		min-block-size: var(--console-control-min-height); max-inline-size: 100%; padding-inline: var(--console-control-gap);
		font: inherit; color: var(--color-text); background: var(--color-surface); border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-sm);
	}
	select:focus-visible { outline: var(--console-chart-line-width) solid var(--color-focus); outline-offset: var(--space-1); }
</style>
