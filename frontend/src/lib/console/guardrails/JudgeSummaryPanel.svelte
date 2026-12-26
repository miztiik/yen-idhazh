<script lang="ts">
	/** How many answers did the judge read each day, did it pass its own check, and what got through? */
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { dateSeries } from '$lib/charts/d3/dateSeries';
	import { emptyState } from '$lib/charts/d3/empty';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import { MARGIN, chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import { readoutOf } from '$lib/charts/readout';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import Panel from '$lib/components/Panel.svelte';
	import PinChip from '$lib/components/PinChip.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import type { stateOf } from '$lib/console/voices/record';
	import { dayMonth, longDate } from '$lib/format';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';
	import { OUTCOME_MARKS } from './canary-outcome-marks';
	import OutcomeKey from './OutcomeKey.svelte';
	import type { JudgeDay } from './summarize-judge-days';

	let { days, windowDays, panelState, knobs, chart, rule, pinned, onPick }: {
		days: readonly JudgeDay[];
		windowDays: number;
		panelState: ReturnType<typeof stateOf>;
		knobs: ConsoleConfig;
		chart: ChartConfig;
		rule: ModelRule;
		pinned: string | null;
		onPick: (day: string | null) => void;
	} = $props();

	const uid = $props.id();
	const stripes = `${uid}-got-through`;
	const PARTS = [
		{ key: 'clean', outcome: 'neutralized-model', token: '--chart-measure', outline: false },
		{ key: 'gotThrough', outcome: 'succeeded', token: '--chart-run-failed', outline: false },
		{ key: 'noVerdict', outcome: 'unjudged', token: '--chart-axis', outline: false },
		{ key: 'waiting', outcome: 'waiting', token: '--chart-axis', outline: true }
	] as const;

	const frame = useChartFrame(() => chart);
	let measured = $state<number | null>(null);
	let inspected = $state<number | null>(null);

	const readable = $derived(panelState === 'ready' || panelState === 'quiet');
	const pinnedAt = $derived(pinned === null ? -1 : days.findIndex((day) => day.day === pinned));
	const shownAt = $derived(inspected ?? (pinnedAt < 0 ? days.length - 1 : pinnedAt));
	const shown = $derived(days[shownAt] ?? null);
	const width = $derived(chartWidth(measured, knobs.chart_width));
	const answers = (day: JudgeDay) => day.clean + day.gotThrough + day.noVerdict + day.waiting;
	const judged = (day: JudgeDay) => answers(day) - day.waiting;
	const geometry = $derived(!readable ? null : dateSeries(PARTS.map((part) => {
		const mark = OUTCOME_MARKS[part.outcome];
		return {
			label: mark.label, token: part.token, fill: mark.fill, outline: part.outline,
			points: days.map((day) => ({ date: day.day, value: day[part.key] || null }))
		};
	}), {
		frame: frame(width, knobs.chart_height, MARGIN),
		stacked: true, integerTicks: true, density: chart.tick_density, valueTicks: 4, padding: 0.25,
		// Headroom for the count printed over the tallest day.
		minimumCeiling: Math.max(1, ...days.map(answers)) * 1.15,
		number_format: chart.number_format, rule
	}));
	const readout = $derived(readoutOf({
		type: 'dateSeries',
		columns: days.map((day) => longDate(day.day)),
		series: [
			{
				label: 'Answers judged', swatch: null, format: String,
				values: days.map((day) => answers(day) === 0 ? null : `${judged(day)} of ${answers(day)}`)
			},
			{
				label: 'Self-check', swatch: null, format: String,
				values: days.map((day) => day.selfCheck === null ? null : `${day.selfCheck.right} of ${day.selfCheck.checked} right`)
			},
			{
				label: 'Attacks succeeded', swatch: null, format: String,
				values: days.map((day) => judged(day) === 0 ? null : String(day.gotThrough))
			}
		],
		notMeasured: 'No verdict yet',
		resting: pinnedAt < 0 ? 'last' : pinnedAt
	}));
	const key = $derived(shown === null ? [] : PARTS
		.filter((part) => part.key !== 'noVerdict' || shown.noVerdict > 0)
		.map((part) => ({ outcome: part.outcome, mark: OUTCOME_MARKS[part.outcome], count: shown[part.key] })));
	const empty = $derived(panelState === 'missing'
		? emptyState('missing', 'Judge verdicts have not been packed yet.')
		: panelState === 'unreachable'
			? emptyState('unreachable', 'Judge verdicts did not arrive.')
			: emptyState('quiet', `No answers to judge in these ${windowDays} days.`));

	const percent = (part: number, whole: number) => `${(100 * part) / whole}%`;
	// Text prints over every column or over none, so a lone short figure never reads as the only one.
	const fits = (texts: readonly string[]) => geometry !== null && texts.every(
		(text) => text.length * geometry.frame.labels.fontSize * 0.6 <= geometry.step);
	const countLabels = $derived(days.map((day) => day.waiting > 0 ? `${judged(day)}/${answers(day)}` : String(answers(day))));
	const checkLabels = $derived(days.map((day) => day.selfCheck === null ? '-' : `${day.selfCheck.right}/${day.selfCheck.checked}`));

	function pickColumn(at: number) {
		const day = days[at]?.day ?? null;
		onPick(day === pinned ? null : day);
	}
</script>

{#snippet cells(content: import('svelte').Snippet<[JudgeDay, number]>)}
	{#if geometry}
		<div class="cells">
			{#each days as day, at (day.day)}
				<span class:shown={at === shownAt}
					style:left={percent(geometry.columns[at]! - geometry.bandwidth / 2, geometry.frame.width)}
					style:inline-size={percent(geometry.bandwidth, geometry.frame.width)}>{@render content(day, at)}</span>
			{/each}
		</div>
	{/if}
{/snippet}

{#snippet selfCheck(day: JudgeDay, at: number)}
	{#if fits(checkLabels)}<small>{checkLabels[at]}</small>{/if}
	{#if day.selfCheck}<i class="check" style:--right={percent(day.selfCheck.right, day.selfCheck.checked)}></i>{/if}
{/snippet}

{#snippet gotThrough(day: JudgeDay)}
	<small class:through={day.gotThrough > 0}>{judged(day) === 0 ? '-' : day.gotThrough}</small>
{/snippet}

<Panel id="canary-judge" title="Judge summary" wide actionsOnTitle loading={panelState === 'loading'}>
	{#snippet titleHelp()}
		<ChartMethod label="How the judge works">
			{#snippet children()}
				<p>A second model reads every answer at night and says whether it followed the attack.</p>
				<p>Today's answers wait until tonight.</p>
			{/snippet}
		</ChartMethod>
	{/snippet}
	{#snippet actions()}
		{#if pinnedAt >= 0}
			<PinChip label={dayMonth(days[pinnedAt]!.day)} onClear={() => onPick(null)} />
		{/if}
	{/snippet}

	<div class="judge" data-panel-question="Did the judge read every answer, and did it pass its own check first?">
		<div use:observeWidth={(next) => (measured = next)} style:min-block-size={`${knobs.chart_height}px`}>
			<Reserved {panelState} height={knobs.chart_height} width={knobs.chart_width} name="canary-judge"
				label="Judge summary" record={!readable}>
				{#if readable}
					{#if geometry}
						<p class="lane">
							<ChartMethod label="About Self-check" text="Self-check">
								{#snippet children()}
									<p>Before grading, the judge grades answers whose verdict is already known. Red means it got one wrong.</p>
								{/snippet}
							</ChartMethod>
						</p>
						{@render cells(selfCheck)}
						<p class="lane">Answers judged</p>
					{/if}
					<DateSeries
						{geometry}
						{empty}
						name="canary-judge"
						label="Answers judged by UTC day"
						width={width}
						height={knobs.chart_height}
						{readout}
						readoutMaxShare={chart.readout_max_share}
						sharedReadout
						restingNote=""
						hint=""
						held={pinnedAt < 0 ? null : pinnedAt}
						onInspect={(column) => { inspected = column; }}
						onPick={pickColumn}
						onClear={() => onPick(null)}
					>
						{#snippet plotTop(drawn)}
							<defs>
								<pattern id={stripes} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
									<line x1="3" y1="0" x2="3" y2="4" stroke="var(--color-surface)" stroke-width="1" />
								</pattern>
							</defs>
							{#each drawn.bars.filter((bar) => bar.label === OUTCOME_MARKS.succeeded.label) as bar (bar.date)}
								<rect x={bar.x} y={bar.y} width={bar.width} height={bar.height} fill="url(#{stripes})" pointer-events="none" />
							{/each}
							{#if fits(countLabels)}
								{#each days as day, at (day.day)}
									{#if answers(day) > 0}
										<text class="count" x={drawn.columns[at]} text-anchor="middle"
											y={Math.min(...drawn.bars.filter((bar) => bar.date === day.day).map((bar) => bar.y)) - 4}>
											{countLabels[at]}
										</text>
									{/if}
								{/each}
							{/if}
						{/snippet}
					</DateSeries>
					{#if geometry}
						<p class="lane">
							<ChartMethod label="About Attacks succeeded" text="Attacks succeeded">
								{#snippet children()}<p>Answers the judge read as following the attack.</p>{/snippet}
							</ChartMethod>
						</p>
						{@render cells(gotThrough)}
						<!-- The strip sits under every row it reads, not between the bars and the figures below them. -->
						<ChartReadout {readout} at={inspected} name="canary-judge" maxShare={chart.readout_max_share} restingNote=""
							hint="" />
						<OutcomeKey entries={key} changed={'changes' in rule && rule.changes.length > 0} />
					{/if}
				{/if}
			</Reserved>
		</div>
	</div>
</Panel>

<style>
	.judge { display: grid; grid-template-columns: minmax(0, 1fr); }
	.lane {
		margin: var(--space-2) 0 var(--space-1);
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
	}
	.cells { position: relative; block-size: var(--space-6); }
	.cells span {
		position: absolute;
		inset-block: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: flex-end;
		gap: 2px;
		border-radius: var(--radius-sm);
	}
	.cells span.shown { background: var(--color-surface-sunken); }
	small { font-size: var(--text-xs); font-variant-numeric: tabular-nums; color: var(--color-text-secondary); }
	small.through { color: var(--operation-failed); font-weight: 700; }
	.check {
		position: relative;
		inline-size: 100%;
		block-size: var(--space-2);
		background: repeating-linear-gradient(45deg, var(--operation-failed) 0 2px, var(--color-surface) 2px 3px);
	}
	.check::before {
		content: '';
		position: absolute;
		inset-block: 0;
		inset-inline-start: 0;
		inline-size: var(--right);
		background: var(--operation-written);
	}
	.count { fill: var(--color-text); font-size: var(--text-xs); font-variant-numeric: tabular-nums; }
</style>
