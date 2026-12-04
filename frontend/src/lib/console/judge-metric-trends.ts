/** What can be plotted from the selected Council attempt for each digest? */
import type { SeriesInput } from '../charts/d3/dateSeries';
import type { ChartToken } from '../charts/theme';
import type { Row } from '../data/ledger';
import {
	PROBABILITY_STATUS, SAMPLE_STATUS, judgeCutoff, judgeNumber, judgeProbabilityEvidence, judgeStatus, type JudgeReading
} from './judge-observations';

type Metric = { column: string; label: string; token: ChartToken };

const CUTOFF_METRICS: readonly Metric[] = [
	{ column: 'sample_precision', label: 'Precision', token: '--judge-precision' },
	{ column: 'sample_recall', label: 'Recall', token: '--judge-recall' },
	{ column: 'sample_average_precision', label: 'Average precision', token: '--judge-average-precision' },
	{ column: 'cutoff_brier_score', label: 'Hard-decision Brier', token: '--judge-cutoff-brier' }
];
const BRIER_METRICS: readonly Metric[] = [
	{ column: 'judge_probability_brier_score', label: 'Probability Brier', token: '--judge-probability-brier' },
	{ column: 'judge_probability_baseline_brier_score', label: 'Baseline Brier', token: '--judge-baseline-brier' }
];
const ECE_METRICS: readonly Metric[] = [
	{ column: 'judge_probability_ece', label: 'Calibration error', token: '--chart-measure' }
];
const PERCENT = 100;

export type JudgeMetricPanel = 'judge-cutoff-trend' | 'judge-calibration-trend';

interface MetricPlot {
	id: string;
	title?: string;
	label: string;
	series: SeriesInput[];
	domain?: [number, number];
	empty: string;
}

function measuredShare(value: Row[string] | undefined): number | null {
	const n = judgeNumber(value);
	return n !== null && n >= 0 && n <= 1 ? n : null;
}

export function judgeMetricTrend(panel: JudgeMetricPanel, calendar: readonly string[], readings: ReadonlyMap<string, JudgeReading>) {
	const cutoff = panel === 'judge-cutoff-trend';
	const days = calendar.map((date) => {
		const cells = readings.get(date)?.cells;
		const status = cells?.[cutoff ? 'sample_status' : 'judge_probability_status'];
		const measured = status === 'measured';
		const evidence = cutoff ? null : judgeProbabilityEvidence(cells?.judge_probability_evidence);
		return {
			date, cells: measured ? cells : undefined,
			cutoff: cutoff ? judgeNumber(cells?.evaluated_cutoff) : null,
			pairs: cutoff ? (cells === undefined ? null : judgeCutoff(cells).binary) : evidence?.pairs ?? null,
			reason: cells === undefined || measured ? null : judgeStatus(status, cutoff ? SAMPLE_STATUS : PROBABILITY_STATUS)
		};
	});

	function series(metrics: readonly Metric[], unit?: '%'): SeriesInput[] {
		return metrics.map(({ column, label, token }) => ({
			label, token, unit,
			points: days.map(({ date, cells }) => {
				const value = measuredShare(cells?.[column]);
				return { date, value: value !== null && unit === '%' ? value * PERCENT : value };
			})
		})).filter(({ points }) => points.some(({ value }) => value !== null));
	}

	const plots: MetricPlot[] = cutoff ? [{
		id: panel, label: 'Reporting cutoff agreement by UTC digest date', series: series(CUTOFF_METRICS, '%'),
		domain: [0, PERCENT], empty: 'No cutoff agreement was measured in this window.'
	}] : [{
		id: panel, title: 'Probability Brier and baseline', label: 'Prior-fit and baseline Brier scores by UTC digest date',
		series: series(BRIER_METRICS), empty: 'No prior-fit Brier score was measured in this window.'
	}, {
		id: 'judge-calibration-error-trend', title: 'Expected calibration error (ECE)', label: 'Expected calibration error by UTC digest date',
		series: series(ECE_METRICS), empty: 'No expected calibration error was measured in this window.'
	}];
	return { plots, days: days.map(({ cells: _cells, ...day }) => day) };
}
