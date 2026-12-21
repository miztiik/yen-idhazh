<script lang="ts">
	import { chartRule, chartFlow, flowShare, visualsPublished, minutesText, coverageText, type ChartTypeHistory as TypeHistory } from './chart-drawing';
	import type { FlowDay } from './drawing-flow';
	import ChartTypeHistory from '$lib/console/pipelines/ChartTypeHistory.svelte';
	import TargetBar from '$lib/components/TargetBar.svelte';
	import Sparkline from '$lib/components/Sparkline.svelte';
	import { movementVerdict } from '$lib/charts/theme';
	import type { TargetSense } from '$lib/charts/targetbar';
	import { flow as placeFlow } from '$lib/charts/d3/flow';
	import Flow from '$lib/charts/d3/Flow.svelte';
	import { emptyState } from '$lib/charts/d3/empty';
	import { AXIS_LABEL_GAP_PX, MARGIN, labelWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { factsOf } from '$lib/charts/readout';
	import { dailyFiguresSummary, dailyFiguresRows } from '$lib/console/daily-figures';
	import type { ChartDay } from '$lib/server/chart-days';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import { shortDate } from '$lib/format';
	import { formatNumber } from '$lib/number-format';
	import { useNumberFormat } from '$lib/number-format-context';
	let { days, flowDays, typeHistory, windowDays, knobs, chart, seriesFloorShare }: {
		days: ChartDay[]; flowDays: readonly FlowDay[]; typeHistory: TypeHistory; windowDays: number;
		knobs: ConsoleConfig; chart: ChartConfig; seriesFloorShare: number;
	} = $props();
	const numberFormat = useNumberFormat();
	const frame = useChartFrame();
	let measured = $state<number | null>(null);
	const thresholds = $derived({ ruleDays: knobs.chart_rule_days, minutesTarget: knobs.chart_minutes_target, coveragePct: knobs.chart_coverage_pct });
	const rule = $derived(chartRule(days, thresholds, windowDays, numberFormat));
	const flow = $derived(chartFlow(flowDays));
	const total = $derived(flow.steps[0]?.value ?? 0);
	const minutes = (value: number | null) => value === null ? '-' : formatNumber(value, numberFormat, { si: false });
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const size = (step: { value: number; share: number }) => `${count(step.value)} (${flowShare(step.value, step.share, total)})`;
	const exact = (step: { value: number; share: number }) => `${count(step.value)} of ${count(total)} reached (${flowShare(step.value, step.share, total)}, rounded)`;
	const detail = $derived(new Map(flow.steps.flatMap((step) =>
		[[step.label, size(step)] as const, ...(step.lost === null ? [] : [[step.lost.label, size(step.lost)] as const])])));
	const readout = $derived(flow.steps.map((step, at) => factsOf(step.label, [
		{ label: 'Count and share', value: exact(step) },
		...(flow.steps[at + 1] ? [{ label: `To ${flow.steps[at + 1].label}`, value: exact(flow.steps[at + 1]) }] : []),
		...(step.lost === null ? [] : [{ label: step.lost.label, value: exact(step.lost) }])
	], 'No recorded stage.')));
	const geometry = $derived.by(() => {
		const width = measured ?? knobs.chart_width;
		const height = knobs.chart_height;
		const box = frame(width, height);
		const nodeWidth = 12;
		const right = Math.ceil(Math.max(0, ...[...detail].flat().map((line) => labelWidth(line, box.labels))) + nodeWidth + AXIS_LABEL_GAP_PX);
		return placeFlow(flow.steps.map((step, index) => ({
			label: step.label, token: step.token, arrived: step.value, left: flow.steps[index + 1]?.value ?? step.value,
			drops: step.lost === null ? [] : [{ label: step.lost.label, count: step.lost.value }]
		})), {
			narrow: width < MARGIN.left + flow.steps.length * right,
			frame: frame(width, height, { ...MARGIN, right }), nodeWidth,
			nodeGap: Math.ceil(2 * box.labels.leading + AXIS_LABEL_GAP_PX), number_format: numberFormat
		});
	});
	const covered = $derived(flow.completeDays.length > 0
		? `${shortDate(flow.completeDays[0])}${flow.completeDays.length > 1 ? ` to ${shortDate(flow.completeDays.at(-1)!)}` : ''} UTC`
		: null);
</script>
<div use:observeWidth={(width) => measured = width} data-windowed="chart-drawing" data-window-days={windowDays}>
	{#if days.length > 0}<p data-lede class="lede">{visualsPublished(days)} visuals published.</p>{/if}
	{#if !rule.narrow}<p data-charts-verdict>{rule.verdict}</p>{/if}
	{#if days.length === 0}<p data-empty="missing">The private chart-drawing day records are unavailable.</p>{/if}
	<p data-comparison="Visuals published against articles that reached drawing.">Visuals published against articles that reached drawing.</p>
	<p data-charts-rule>Over {thresholds.ruleDays} days with the chart-only gate on, chart drawing is retired above {thresholds.minutesTarget} minutes per published visual or below {thresholds.coveragePct}% of the items carrying a published visual.</p>
	<div data-charts="rule">
		{#if rule.narrow}<p data-window-too-narrow="chart-drawing">The rule reads {thresholds.ruleDays} days. Widen the window to see it.</p>
		{:else}
			<div class="auto-grid">
				<div data-rule-figure="minutes">
				<TargetBar marks={rule.minutesMarks} label="Minutes per visual" valueText={rule.minutes === null ? 'Not measured' : minutesText(rule.minutes, numberFormat)}
					targetText="Retired above {thresholds.minutesTarget}, on the median day." emptyNote="No minutes are on record." />
				<Sparkline marks={rule.minutesTrend} series={{ label: 'Minutes per visual', format: (value) => minutesText(value, numberFormat) }}
					strip={{ name: 'chart-minutes', maxShare: 1, hint: 'Point at the line to read a day.' }} width={220} height={30} label="Minutes per visual across the window" />
				{@render movement(rule.minutesTrend.movement, rule.minutesMarks.sense, 'minutes')}
				</div><div data-rule-figure="coverage">
				<TargetBar marks={rule.coverageMarks} label="Published articles with a visual" valueText={rule.coverage === null ? 'Not measured' : coverageText(rule.coverage, numberFormat)}
					targetText="Retired below {thresholds.coveragePct}%, on the median day." emptyNote="No published item carries a chart reading." />
				<Sparkline marks={rule.coverageTrend} series={{ label: 'Articles with a visual', format: (value) => coverageText(value, numberFormat) }}
					strip={{ name: 'chart-coverage', maxShare: 1, hint: 'Point at the line to read a day.' }} width={220} height={30} label="Articles with a visual across the window" />
				{@render movement(rule.coverageTrend.movement, rule.coverageMarks.sense, 'coverage')}
				</div>
			</div>
		{/if}
	</div>
	{#if flow.empty}
		<p data-empty={flow.completeCount ? 'quiet' : 'missing'}>{flow.reason}</p>
		<dl class="independent">
			{#each flow.independent as stage (stage.label)}
				<div><dt>{stage.label}</dt><dd>{stage.count === null ? 'Unavailable' : `${count(stage.count)} recorded in ${count(stage.days)} of ${count(windowDays)} selected UTC days`}</dd></div>
			{/each}
		</dl>
	{:else}
		<p data-flow-shares>All shares are out of {count(total)} recorded items reached on
			{count(flow.completeCount)} of {count(windowDays)} selected UTC days{covered ? ` (${covered})` : ''}. Percentages are rounded.</p>
		<div data-flow="chart"><Flow {geometry} empty={emptyState('quiet', 'No visual-planner counts are recorded.')}
			name="chart-drawing" label="Recorded counts and shares through chart drawing" width={knobs.chart_width} height={knobs.chart_height}
			{readout} labelDetails={detail} readoutMaxShare={chart.readout_max_share} />
		</div>
		<p class="scope-note">Decisions received is an assembly count, not a model-call count. Drafts minus published compares recorded counts; a chart in the edition may have been drafted earlier.</p>
	{/if}
	<ChartTypeHistory history={typeHistory} {chart} {seriesFloorShare} />
	<details data-charts="daily" data-daily-figures="pipelines" data-daily-rows={days.length}>
		<summary data-charts-toggle>{dailyFiguresSummary(windowDays)}</summary>
		<p>{dailyFiguresRows(windowDays)} A dash means no minutes are on record.</p>
		<div class="console-table" data-charts="table"><table>
			<thead><tr><th>Day</th><th>Reached</th><th>Asked the model</th><th>Visuals drafted</th><th>Visuals published</th><th>Items published</th><th>Minutes spent</th><th>Minutes per visual</th></tr></thead>
			<tbody>{#each days as day (day.date)}<tr data-chart-day={day.date}>
				<td>{day.date}</td><td data-charts-cell="reached">{day.reached}</td><td data-charts-cell="asked">{day.asked}</td><td data-charts-cell="drafted">{day.drafted}</td>
				<td data-charts-cell="published">{day.published}</td><td data-charts-cell="items">{day.items}</td><td data-charts-cell="minutes">{minutes(day.plannerMinutes)}</td><td data-charts-cell="per-chart">{minutes(day.minutesPerChart)}</td>
			</tr>{/each}</tbody>
		</table></div>
	</details>
</div>
{#snippet movement(value: number | null, sense: TargetSense, name: string)}
	{#if value !== null}<p data-rule-move={name}><span data-movement={value.toFixed(4)} data-polarity={sense}
		data-movement-verdict={movementVerdict(value, sense)} data-movement-paint="color">{value >= 0 ? '+' : ''}{formatNumber(value * 100, numberFormat, { si: false })}%</span> across this window</p>{/if}
{/snippet}
<style>
	.lede { font-size: var(--text-2xl); }
	[data-flow="chart"] :global(svg) { inline-size: 100%; max-inline-size: 100%; block-size: auto; }
	.scope-note, .independent { color: var(--color-text-secondary); font-size: var(--console-small-size); line-height: var(--console-small-leading); }
	.independent { display: flex; flex-wrap: wrap; gap: var(--space-3); }
	.independent dt { font-weight: 600; }
	.independent dd { margin: 0; }
	details { margin-block-start: var(--space-6); font-size: var(--text-sm); }
	details[open] { padding: var(--space-5); border: 1px solid var(--color-rule); border-radius: var(--radius-lg); background: var(--color-surface); box-shadow: var(--shadow-sm); }
</style>
