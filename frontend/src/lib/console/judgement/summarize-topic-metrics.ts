/** What does each registered topic-tree metric read over the window, newest day first? */
import type { Row } from '../../data/ledger';
import type { Metric, TopicMetricsRegistry } from '../../../../../packages/common-contracts/src/schemas/config-files/topic-metrics.schema.ts';
import type { NumberFormatConfig } from '../../number-format';
import { formatNumber } from '../../number-format';
import { compareRuns } from '../queries/shared';

export type TopicMetric = Metric;
export type MetricDay = { value: number; low: number | null; high: number | null };

export interface MetricReading {
	metric: Metric;
	/** One entry per window day; null where no run measured it. */
	days: (MetricDay | null)[];
	now: (MetricDay & { date: string }) | null;
	/** True only for a measured value outside a declared target. */
	offTarget: boolean;
}

const cell = (row: Row, name: string): number | null => {
	const value = row[name];
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

/** Live rows of the metric's current definition, by day. */
function rowsByDay(rows: readonly Row[], metric: Metric): Map<string, Row[]> {
	const byDay = new Map<string, Row[]>();
	for (const row of rows) {
		if (row.metric_id !== metric.id || row.population !== 'live' || row.metric_version !== metric.version) continue;
		const day = String(row.date);
		byDay.set(day, [...(byDay.get(day) ?? []), row]);
	}
	return byDay;
}

/**
 * A day's runs combine by summing numerators and denominators, so a share over several runs weighs each one's cases.
 * A count of what each run did adds up instead. An interval is kept only where one run measured the day.
 */
function combine(rows: readonly Row[], metric: Metric): MetricDay | null {
	let numerator = 0;
	let denominator = 0;
	for (const row of rows) {
		const [top, bottom] = [cell(row, 'numerator'), cell(row, 'denominator')];
		if (top === null || bottom === null || bottom <= 0) continue;
		numerator += top;
		denominator += bottom;
	}
	if (denominator === 0) return null;
	const [only] = rows.length === 1 ? rows : [];
	return {
		value: metric.adds_over_runs ? numerator : numerator / denominator,
		low: only === undefined ? null : cell(only, 'interval_low'),
		high: only === undefined ? null : cell(only, 'interval_high')
	};
}

const TOLERANCE = 1e-9;

export function missesTarget(metric: Metric, value: number): boolean {
	const { at_least, at_most } = metric.target ?? {};
	return (at_least !== undefined && value < at_least - TOLERANCE) || (at_most !== undefined && value > at_most + TOLERANCE);
}

/** One reading per registered metric, in the registry's order. */
export function readTopicMetrics(
	rows: readonly Row[], registry: TopicMetricsRegistry, calendar: readonly string[]
): MetricReading[] {
	return registry.metrics.map((metric) => {
		const byDay = rowsByDay(rows, metric);
		const days = calendar.map((day) => combine(byDay.get(day) ?? [], metric));
		const at = days.findLastIndex((day) => day !== null);
		const now = at < 0 ? null : { ...days[at]!, date: calendar[at]! };
		return { metric, days, now, offTarget: now !== null && missesTarget(metric, now.value) };
	});
}

export interface BrokenRules {
	count: number;
	/** The newest day any tree rule was measured. */
	asOf: string | null;
	parts: { name: string; count: number }[];
}

/** Rules are read from each one's newest run, so a rerun of the day replaces the reading it repeats. */
export function countBrokenRules(rows: readonly Row[], registry: TopicMetricsRegistry): BrokenRules {
	const parts: BrokenRules['parts'] = [];
	let asOf: string | null = null;
	for (const metric of registry.metrics.filter((one) => one.level === 'tree')) {
		const newest = [...rowsByDay(rows, metric).values()].flat()
			.sort((a, b) => compareRuns(b.run_id, a.run_id))[0];
		if (newest === undefined) continue;
		const count = cell(newest, 'numerator') ?? 0;
		parts.push({ name: metric.name, count });
		if (asOf === null || String(newest.date) > asOf) asOf = String(newest.date);
	}
	return { count: parts.reduce((sum, part) => sum + part.count, 0), asOf, parts };
}

/** Days whose judge missed a planted known answer, so its verdicts that day do not count. */
export function plantedFailures(readings: readonly MetricReading[], calendar: readonly string[]): string[] {
	const planted = readings.find((reading) => reading.metric.id === 'judge_planted_caught');
	if (planted === undefined) return [];
	return calendar.filter((_, at) => {
		const day = planted.days[at];
		return day !== null && day !== undefined && missesTarget(planted.metric, day.value);
	});
}

export function metricValue(metric: Metric, value: number, format: NumberFormatConfig): string {
	if (metric.unit === 'share') return `${formatNumber(value * 100, format, { si: false })}%`;
	if (metric.unit === 'score') return formatNumber(value, format, { si: false });
	const unit = metric.unit === 'count' ? '' : metric.unit === 'milliseconds' ? ' ms' : metric.unit === 'megabytes' ? ' MB' : ` ${metric.unit}`;
	return `${formatNumber(value, format)}${unit}`;
}

export function metricTarget(metric: Metric, format: NumberFormatConfig): string {
	const { at_least, at_most } = metric.target ?? {};
	const said = (value: number) => metricValue(metric, value, format);
	if (at_least !== undefined && at_most !== undefined) return at_least === at_most ? said(at_least) : `${said(at_least)} to ${said(at_most)}`;
	if (at_least !== undefined) return `at least ${said(at_least)}`;
	return at_most === undefined ? 'no target' : `at most ${said(at_most)}`;
}

export const LEVEL_TITLES: Record<Metric['level'], string> = {
	story_cluster: 'Story clusters', event: 'Events', topic: 'Topics', tree: 'Tree rules', judge: 'Judge',
	store: 'Store', hot_pill: 'Hot-topic pill'
};

/** Levels with a card: every level the registry holds but the tree's rules, which the health panel reads. */
export const CARD_LEVELS: readonly Metric['level'][] = ['story_cluster', 'event', 'topic', 'judge', 'store', 'hot_pill'];

/** A level's card rows: climb first, then vetoes with the missed ones first. */
export function cardReadings(readings: readonly MetricReading[], level: Metric['level']) {
	const held = readings.filter((reading) => reading.metric.level === level);
	return {
		all: held,
		climb: held.find((reading) => reading.metric.role === 'climb') ?? null,
		vetoes: held.filter((reading) => reading.metric.role === 'veto')
			.sort((a, b) => Number(b.offTarget) - Number(a.offTarget))
	};
}
