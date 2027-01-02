/** Project corpus harvest receipts into synchronized UTC run and day views: run outcomes, additions and removals. */

import { factsOf, type FactInput, type ReadoutFacts } from '../../charts/readout';
import type { Row } from '../../data/slice-shapes';
import { clockUtc, dayMonth, longDate } from '../../format';
import {
	projectRunDaySeries, RUN_GRAIN_COLLAPSE_DAYS, type RunDayGrain, type RunDaySeries
} from '../project-run-day-series';
import {
	corpusBucketOf,
	corpusCount,
	corpusFaultLabels,
	corpusOutcomeLabels,
	sumCorpusCounts,
	type CorpusBucket,
	type CorpusFaultReason,
	type CorpusStatus
} from './corpus-run-rows';

export type CorpusPlotKind = 'cadence' | 'flow';

/** Bottom-to-top stack of one bar: articles swapped in, added to free space, then removed without a replacement. */
export const CORPUS_FLOW_SERIES = [
	{ key: 'replaced', label: 'Replaced an old article', token: '--chart-measure' },
	{ key: 'grown', label: 'Filled free space', token: '--chart-published' },
	{ key: 'unreplaced', label: 'Removed, not replaced', token: '--chart-run-warning' }
] as const;

export interface CorpusPlotItem {
	readonly kind: RunDayGrain;
	readonly key: string;
	readonly day: string;
	readonly indexInDay: number;
	readonly runsInDay: number;
	readonly observedAt: string;
	readonly digestDate: string;
	readonly runId: string;
	readonly attempt: number;
	readonly trigger: string;
	readonly status: CorpusStatus;
	readonly bucket: CorpusBucket;
	readonly inputCoverage: string;
	readonly faultReason: CorpusFaultReason | null;
	/** Articles added; null when no update completed. */
	readonly newRows: number | null;
	readonly evictedRows: number | null;
	/** Removals that no addition in the same run took the place of. */
	readonly unreplacedRows: number;
	readonly runs: readonly Row[];
}

export interface CorpusSelection {
	readonly day: string;
	readonly item: CorpusPlotItem | null;
}

export interface CorpusView extends RunDaySeries<Row, CorpusPlotItem> {
	readonly days: readonly string[];
	readonly unavailable: ReadonlySet<string>;
	readonly totals: Readonly<Record<CorpusBucket | 'total', number>>;
	readonly hasUncounted: boolean;
	readonly hasUnavailable: boolean;
}

export function corpusRunKey(run: Row): string {
	return `${String(run.date)}/${String(run.run_id)}/${String(run.attempt)}`;
}

export function corpusFlowParts(item: Pick<CorpusPlotItem, 'newRows' | 'evictedRows' | 'unreplacedRows'>) {
	const replaced = Math.max(0, (item.evictedRows ?? 0) - item.unreplacedRows);
	return { replaced, grown: Math.max(0, (item.newRows ?? 0) - replaced), unreplaced: item.unreplacedRows };
}

function unreplacedOf(run: Row): number {
	const added = corpusCount(run.new_rows);
	return added === null ? 0 : Math.max(0, (corpusCount(run.evicted_rows) ?? 0) - added);
}

function asItem(run: Row, day: string, indexInDay: number, runsInDay: number): CorpusPlotItem {
	const status = String(run.status) as CorpusStatus;
	return {
		kind: 'run',
		key: corpusRunKey(run),
		day,
		indexInDay,
		runsInDay,
		observedAt: String(run.observed_at_utc),
		digestDate: String(run.digest_date ?? run.date),
		runId: String(run.run_id),
		attempt: Number(run.attempt),
		trigger: String(run.trigger),
		status,
		bucket: corpusBucketOf(status),
		inputCoverage: String(run.input_coverage),
		faultReason: run.fault_reason == null ? null : String(run.fault_reason) as CorpusFaultReason,
		newRows: corpusCount(run.new_rows),
		evictedRows: corpusCount(run.evicted_rows),
		unreplacedRows: unreplacedOf(run),
		runs: [run]
	};
}

function combineDay(day: string, list: readonly Row[]): CorpusPlotItem {
	const latest = asItem(list.at(-1)!, day, 0, 1);
	return {
		...latest,
		kind: 'day',
		key: day,
		newRows: sumCorpusCounts(list, 'new_rows'),
		evictedRows: sumCorpusCounts(list, 'evicted_rows'),
		unreplacedRows: list.reduce((sum, row) => sum + unreplacedOf(row), 0),
		runs: list
	};
}

/** Derive aligned UTC items and totals for the harvest charts. */
export function deriveCorpusView(input: {
	runs: readonly Row[];
	calendar: readonly string[];
	unavailableDays: readonly string[];
	requestedGrain: RunDayGrain;
	plotWidth: number;
	minBarSlotPx: number;
}): CorpusView {
	const { runs, calendar, unavailableDays, requestedGrain, plotWidth, minBarSlotPx } = input;
	const unavailable = new Set(unavailableDays);
	const series = projectRunDaySeries({
		runs,
		calendar,
		utcDayOf: (run) => String(run.date),
		requestedGrain,
		plotWidth,
		minBarSlotPx,
		collapseAtDays: RUN_GRAIN_COLLAPSE_DAYS,
		projectRun: asItem,
		summarizeDay: combineDay
	});
	const { runsInWindow, items } = series;

	const totals = { total: runsInWindow.length, updated: 0, unchanged: 0, contended: 0, failed: 0 };
	for (const run of runsInWindow) totals[corpusBucketOf(String(run.status) as CorpusStatus)] += 1;

	return {
		...series,
		days: calendar,
		unavailable,
		totals,
		hasUncounted: items.some((item) => item.newRows === null),
		hasUnavailable: calendar.some((day) => unavailable.has(day))
	};
}

/**
 * Place one bar inside its UTC day slot. Bars are sized for `peakRuns`, the busiest day, so all share one
 * width; a crowded window gives up padding, then gaps, before a bar spills over.
 */
export function itemRectX(
	dayCount: number,
	dayIndex: number,
	indexInDay: number,
	runsInDay: number,
	peakRuns: number,
	left: number,
	plotWidth: number
) {
	const slotW = plotWidth / Math.max(1, dayCount);
	const slotLeft = left + dayIndex * slotW;
	const fit = Math.max(1, peakRuns, runsInDay);
	const pad = Math.max(0.5, Math.min(8, slotW * 0.14, (slotW - 1.5 * fit) / 2));
	const innerW = slotW - pad * 2;
	const gap = fit > 1
		? Math.max(0, Math.min(3, Math.max(0.5, innerW * 0.04), innerW / fit - 1.5))
		: 0;
	const barW = Math.min(30, (innerW - gap * (fit - 1)) / fit);
	const groupW = barW * runsInDay + gap * Math.max(0, runsInDay - 1);
	const startX = slotLeft + (slotW - groupW) / 2;
	return {
		slotLeft,
		slotW,
		x: startX + indexInDay * (barW + gap),
		w: barW,
		groupX: startX,
		groupW
	};
}

/** Select evenly spaced UTC date ticks without crowding, always preserving the newest day. */
export function dayTickIndices(dayCount: number, plotWidth: number, density: number): number[] {
	if (dayCount <= 0) return [];
	const slotWidth = plotWidth / dayCount;
	const maxTicks = Math.max(2, Math.min(density + 2, Math.floor(plotWidth / 58)));
	if (dayCount <= maxTicks) return Array.from({ length: dayCount }, (_, i) => i);
	const step = Math.ceil((dayCount - 1) / (maxTicks - 1));
	const out: number[] = [];
	for (let i = 0; i < dayCount - 1; i += step) out.push(i);
	if (out.at(-1) !== dayCount - 1) {
		if (out.length > 0 && (dayCount - 1 - out.at(-1)!) * slotWidth < 52) out.pop();
		out.push(dayCount - 1);
	}
	return out;
}

export function corpusItemHeading(item: CorpusPlotItem): string {
	return item.kind === 'run'
		? `${dayMonth(item.day)} ${clockUtc(item.observedAt)}`
		: `${longDate(item.day)} UTC (${item.runs.length} ${item.runs.length === 1 ? 'run' : 'runs'})`;
}

/** Build typed hover facts for the Console's single `ChartTooltip` surface. */
export function corpusHoverFacts(
	plotKind: CorpusPlotKind,
	day: string,
	item: CorpusPlotItem | null,
	unavailable: boolean,
	formatInt: (value: number) => string
): ReadoutFacts {
	if (item === null) {
		return factsOf(
			`${longDate(day)} UTC`,
			[{ label: unavailable ? 'Evidence unavailable' : 'No harvest runs recorded', value: '' }],
			'Unknown'
		);
	}
	const heading = corpusItemHeading(item);
	const facts: FactInput[] = [];
	const count = (value: number | null) => value === null ? null : formatInt(value);
	if (plotKind === 'cadence') {
		facts.push({ label: 'Outcome', value: corpusOutcomeLabels[item.status] });
		if (item.kind === 'run') {
			facts.push({ label: 'Run', value: `attempt ${item.attempt} (${item.trigger})` });
			facts.push({ label: 'Digest', value: `${dayMonth(item.digestDate)} UTC` });
			facts.push({ label: 'Input coverage', value: item.inputCoverage.replaceAll('_', ' ') });
		}
		if (item.faultReason !== null) {
			facts.push({ label: 'Fault', value: corpusFaultLabels[item.faultReason] });
		}
		facts.push({ label: 'Added', value: count(item.newRows) });
		facts.push({ label: 'Removed', value: count(item.evictedRows) });
	} else if (item.newRows !== null) {
		facts.push({ label: 'Added', value: count(item.newRows) });
		facts.push({ label: 'Removed', value: count(item.evictedRows) });
		const parts = corpusFlowParts(item);
		for (const series of CORPUS_FLOW_SERIES) {
			if (parts[series.key] > 0) facts.push({ label: series.label, swatch: `var(${series.token})`, value: formatInt(parts[series.key]) });
		}
	} else {
		facts.push({
			label: 'Not counted',
			value: item.faultReason !== null ? corpusFaultLabels[item.faultReason] : corpusOutcomeLabels[item.status]
		});
	}
	return factsOf(heading, facts, 'Unknown');
}
