<script lang="ts">
	import Panel from '$lib/components/Panel.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import DateSeries from '$lib/charts/d3/DateSeries.svelte';
	import { dateSeries } from '$lib/charts/d3/dateSeries';
	import { emptyState } from '$lib/charts/d3/empty';
	import type { ModelRule } from '$lib/charts/d3/model-rule';
	import { MARGIN, chartWidth, observeWidth } from '$lib/charts/frame';
	import { useChartFrame } from '$lib/charts/label-context';
	import type { ReadoutLine } from '$lib/charts/readout';
	import { judgeMetricTrend, type JudgeMetricPanel } from '$lib/console/judge-metric-trends';
	import { judgeDecimal, type JudgeReading } from '$lib/console/judge-observations';
	import type { PanelState } from '$lib/console/waiting';
	import { longDate } from '$lib/format';
	import { numberFormatter } from '$lib/number-format';
	import type { ChartConfig, ConsoleConfig } from '$lib/server/config';

	let { id, calendar, readings, selected, historyState, rule, noteFor, knobs, chart, onPick }: {
		id: JudgeMetricPanel;
		calendar: readonly string[];
		readings: ReadonlyMap<string, JudgeReading>;
		selected: string | null;
		historyState: PanelState;
		rule: ModelRule;
		noteFor: (date: string) => string;
		knobs: ConsoleConfig;
		chart: ChartConfig;
		onPick: (date: string) => void;
	} = $props();

	let measured = $state<number | null>(null);
	const frame = useChartFrame(() => chart);
	const width = $derived(chartWidth(measured, knobs.chart_width));
	const number = $derived(numberFormatter(chart.number_format));
	const picked = $derived(selected !== null ? calendar.indexOf(selected) : -1);
	const cutoff = $derived(id === 'judge-cutoff-trend');
	const title = $derived(cutoff ? 'Cutoff agreement over time' : 'Prior-fit calibration over time');
	const trend = $derived(judgeMetricTrend(id, calendar, readings));
	const reasons = $derived(trend.days.map(({ date, reason }) => reason ?? (readings.has(date) ? null : noteFor(date))));
	const facts = $derived(trend.days.map(({ cutoff: score, pairs }): ReadoutLine[] => [
		...(score === null ? [] : [{ label: 'Reporting cutoff', value: judgeDecimal(score, chart.number_format), swatch: null }]),
		...(pairs === null ? [] : [{
			label: cutoff ? 'Agreed YES/NO pairs' : 'New agreed pairs',
			value: number(pairs, { exact: true }), swatch: null
		}])
	]));
	const plots = $derived(trend.plots.map((plot) => {
		const geometry = dateSeries(plot.series, {
			frame: frame(width, knobs.chart_height, MARGIN), density: chart.tick_density, valueTicks: 4, padding: 0.25,
			number_format: chart.number_format, rule, domain: plot.domain
		});
		return {
			...plot, geometry,
			readout: geometry === null ? null : {
				...geometry.readout,
				columns: calendar.map(longDate), events: facts, notMeasuredAt: reasons,
				resting: picked < 0 ? geometry.readout.resting : picked
			}
		};
	}));
</script>

<Panel {id} {title} heading="h3" wide>
	<div class="judge-trend" use:observeWidth={(next) => measured = next}
		data-panel-question={cutoff ? 'How did the score agree with the judge over time?' : 'How well did prior fits predict new judge answers?'}
		data-model-rule="yes" data-model-rule-name={id}>
		{#if cutoff}
			<p data-lede data-comparison="Score decisions against agreed YES or NO judge answers.">
				Precision and recall use the saved reporting cutoff. Hard-decision Brier is the share of cutoff decisions that
				disagreed with the judge. Average precision summarizes all cutoffs. These are sample readings, not human accuracy.
			</p>
		{:else}
			<p data-lede data-comparison="Prior fit and baseline against new agreed judge answers.">
				Probability Brier compares an earlier fit with its saved baseline on the same new pairs.
				Expected calibration error measures how far predicted YES probabilities were from the judge's YES rates.
				Lower is better for both.
			</p>
		{/if}
		{#each plots as plot (plot.id)}
			<div class="judge-trend-plot">
				{#if plot.title}<h4>{plot.title}</h4>{/if}
				<Reserved record panelState={historyState} {width} height={knobs.chart_height} name={plot.id} label={plot.label}>
					<DateSeries geometry={plot.geometry} empty={emptyState('quiet', reasons[picked] ?? plot.empty)}
						name={plot.id} label={plot.label} {width} height={knobs.chart_height} readout={plot.readout}
						readoutMaxShare={chart.readout_max_share} picked={picked < 0 ? null : picked} tintPicked={!cutoff}
						onPick={(index) => onPick(calendar[index]!)} restingNote=" (selected digest)"
						hint="Left and Right inspect dates. Click, tap or press Enter to select a digest."
						hintOne="Click, tap or press Enter to select this digest." />
				</Reserved>
			</div>
		{/each}
	</div>
</Panel>

<style>
	.judge-trend, .judge-trend-plot { display: grid; gap: var(--space-2); min-inline-size: 0; }
	.judge-trend { row-gap: var(--space-4); }
	p, h4 { margin: 0; }
</style>
