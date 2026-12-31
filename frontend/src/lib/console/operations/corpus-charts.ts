/** Project corpus harvest receipts into synchronized UTC cadence, storage, replacement and intake-yield views. */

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
	formatStorageBytes,
	type CorpusBucket,
	type CorpusFaultReason,
	type CorpusStatus
} from './corpus-run-rows';

export type CorpusPlotKind = 'cadence' | 'stored' | 'replaced' | 'removed' | 'yield';

export interface YieldParts {
	readonly obs: number;
	readonly admitted: number;
	readonly held: number;
	readonly quality: number;
	readonly extract: number;
	readonly fetch: number;
	readonly invalid: number;
}

export interface YieldSeriesDef {
	readonly key: Exclude<keyof YieldParts, 'obs'>;
	readonly label: string;
	readonly token: string;
	readonly optional?: boolean;
}

/** Fixed bottom-to-top intake stack using distinct Console tokens across light and dark themes. */
export const CORPUS_YIELD_SERIES: readonly YieldSeriesDef[] = [
	{ key: 'admitted', label: 'Admitted', token: '--chart-published' },
	{ key: 'held', label: 'Already held / capped', token: '--chart-measure' },
	{ key: 'quality', label: 'Quality rejected', token: '--chart-thermal-violet' },
	{ key: 'extract', label: 'Extract failed', token: '--chart-run-warning' },
	{ key: 'fetch', label: 'Fetch failed', token: '--chart-run-failed' },
	{ key: 'invalid', label: 'Invalid files', token: '--chart-8', optional: true }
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
	readonly rowsBefore: number | null;
	readonly rowsAfter: number | null;
	readonly newRows: number | null;
	readonly evictedRows: number | null;
	readonly removalObservedAt: string | null;
	readonly partialRemovals: boolean;
	readonly monthEvictedRows: number | null;
	readonly storedBytes: number | null;
	readonly rotationMonth: string | null;
	readonly capacityRows: number | null;
	readonly monthTargetRows: number | null;
	readonly monthReplacedAfter: number | null;
	readonly truncatedCandidates: number | null;
	readonly runs: readonly Row[];
	readonly parts: YieldParts | null;
}

export interface CorpusSelection {
	readonly day: string;
	readonly item: CorpusPlotItem | null;
}

export interface CorpusView extends RunDaySeries<Row, CorpusPlotItem> {
	readonly days: readonly string[];
	readonly unavailable: ReadonlySet<string>;
	readonly totals: Readonly<Record<CorpusBucket | 'total', number>>;
	readonly hasInvalid: boolean;
	readonly hasZeroObs: boolean;
	readonly hasUnavailable: boolean;
}

export function corpusRunKey(run: Row): string {
	return `${String(run.date)}/${String(run.run_id)}/${String(run.attempt)}`;
}

/** Partition one harvest receipt's assessed files into additive counts summing to `observed_items`. */
export function yieldPartsOf(run: Row): YieldParts | null {
	const obs = corpusCount(run.observed_items);
	if (obs === null || obs <= 0) return null;
	const admitted = corpusCount(run.new_rows) ?? 0;
	const fetch = corpusCount(run.fetch_failed_items) ?? 0;
	const extract = corpusCount(run.extract_failed_items) ?? 0;
	const quality = corpusCount(run.quality_rejected_items) ?? 0;
	const invalid = corpusCount(run.invalid_items) ?? 0;
	const held = Math.max(0, obs - admitted - fetch - extract - quality - invalid);
	return { obs, admitted, held, quality, extract, fetch, invalid };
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
		rowsBefore: corpusCount(run.rows_before),
		rowsAfter: corpusCount(run.rows_after),
		newRows: corpusCount(run.new_rows),
		evictedRows: corpusCount(run.evicted_rows),
		removalObservedAt: corpusCount(run.evicted_rows) === null ? null : String(run.observed_at_utc),
		partialRemovals: false,
		monthEvictedRows: corpusCount(run.month_target_rows) === null ? null : corpusCount(run.evicted_rows),
		storedBytes: corpusCount(run.stored_bytes),
		rotationMonth: typeof run.rotation_month === 'string' ? run.rotation_month : null,
		capacityRows: corpusCount(run.capacity_rows),
		monthTargetRows: corpusCount(run.month_target_rows),
		monthReplacedAfter: corpusCount(run.month_replaced_after),
		truncatedCandidates: corpusCount(run.truncated_candidates),
		runs: [run],
		parts: yieldPartsOf(run)
	};
}

function combineDay(day: string, list: readonly Row[]): CorpusPlotItem {
	const latest = list[list.length - 1]!;
	const status = String(latest.status) as CorpusStatus;
	const verifiedRows = list.filter((row) => corpusCount(row.rows_after) !== null);
	const verifiedRep = list.filter((row) => corpusCount(row.month_replaced_after) !== null &&
		corpusCount(row.month_target_rows) !== null);
	const firstVerified = verifiedRows[0] ?? null;
	const lastVerified = verifiedRows.at(-1) ?? null;
	const lastRep = verifiedRep.at(-1) ?? null;
	const dayAdded = verifiedRows.reduce((sum, row) => sum + (corpusCount(row.new_rows) ?? 0), 0);
	const removalRuns = list.filter((row) => corpusCount(row.evicted_rows) !== null);
	const removals = removalRuns.flatMap((row) => {
		const count = corpusCount(row.evicted_rows);
		return count === null ? [] : [count];
	});
	const measured = list.map(yieldPartsOf).filter((parts): parts is YieldParts => parts !== null);
	const parts = measured.length === 0 ? null : measured.reduce<YieldParts>((acc, cur) => ({
		obs: acc.obs + cur.obs,
		admitted: acc.admitted + cur.admitted,
		held: acc.held + cur.held,
		quality: acc.quality + cur.quality,
		extract: acc.extract + cur.extract,
		fetch: acc.fetch + cur.fetch,
		invalid: acc.invalid + cur.invalid
	}), { obs: 0, admitted: 0, held: 0, quality: 0, extract: 0, fetch: 0, invalid: 0 });
	const truncRuns = list.map((row) => corpusCount(row.truncated_candidates)).filter((v): v is number => v !== null);
	return {
		kind: 'day',
		key: day,
		day,
		indexInDay: 0,
		runsInDay: 1,
		observedAt: String(latest.observed_at_utc),
		digestDate: String(latest.digest_date ?? day),
		runId: String(latest.run_id),
		attempt: Number(latest.attempt),
		trigger: String(latest.trigger),
		status,
		bucket: corpusBucketOf(status),
		inputCoverage: String(latest.input_coverage),
		faultReason: latest.fault_reason == null ? null : String(latest.fault_reason) as CorpusFaultReason,
		rowsBefore: firstVerified ? corpusCount(firstVerified.rows_before) : null,
		rowsAfter: lastVerified ? corpusCount(lastVerified.rows_after) : null,
		newRows: verifiedRows.length > 0 ? dayAdded : null,
		evictedRows: removals.length > 0 ? removals.reduce((sum, count) => sum + count, 0) : null,
		removalObservedAt: removalRuns.length > 0 ? String(removalRuns.at(-1)!.observed_at_utc) : null,
		partialRemovals: removalRuns.length > 0 && removalRuns.length < list.length,
		monthEvictedRows: verifiedRep.length > 0
			? verifiedRep.reduce((sum, row) => sum + (corpusCount(row.evicted_rows) ?? 0), 0) : null,
		storedBytes: lastVerified ? corpusCount(lastVerified.stored_bytes) : null,
		rotationMonth: lastRep && typeof lastRep.rotation_month === 'string' ? lastRep.rotation_month : null,
		capacityRows: lastVerified ? corpusCount(lastVerified.capacity_rows) : null,
		monthTargetRows: lastRep ? corpusCount(lastRep.month_target_rows) : null,
		monthReplacedAfter: lastRep ? corpusCount(lastRep.month_replaced_after) : null,
		truncatedCandidates: truncRuns.length > 0 ? truncRuns.reduce((a, b) => a + b, 0) : null,
		runs: list,
		parts
	};
}

/** Narrow screens at <=14D allow compact per-run bars down to 2px before auto-collapsing. */
const NARROW_WINDOW_MAX_DAYS = 14;
const NARROW_MIN_BAR_SLOT_PX = 2;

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
	const narrowWindow = calendar.length <= NARROW_WINDOW_MAX_DAYS;
	const effectiveMinBarSlotPx = narrowWindow
		? Math.min(minBarSlotPx, NARROW_MIN_BAR_SLOT_PX)
		: minBarSlotPx;
	const series = projectRunDaySeries({
		runs,
		calendar,
		utcDayOf: (run) => String(run.date),
		requestedGrain,
		plotWidth,
		daySlotGutterPx: narrowWindow && plotWidth < 400 ? 2 : 4,
		minBarSlotPx: effectiveMinBarSlotPx,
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
		hasInvalid: items.some((item) => (item.parts?.invalid ?? 0) > 0),
		hasZeroObs: items.some((item) => item.parts === null),
		hasUnavailable: calendar.some((day) => unavailable.has(day))
	};
}

/** Place one bar inside its UTC day slot with consistent gutters across all plots. */
export function itemRectX(
	dayCount: number,
	dayIndex: number,
	indexInDay: number,
	runsInDay: number,
	left: number,
	plotWidth: number
) {
	const slotW = plotWidth / Math.max(1, dayCount);
	const slotLeft = left + dayIndex * slotW;
	const pad = Math.min(8, slotW * 0.14);
	const innerW = Math.max(4, slotW - pad * 2);
	const gap = runsInDay > 1 ? Math.min(3, Math.max(0.5, innerW * 0.04)) : 0;
	const barW = Math.min(30, Math.max(1.5, (innerW - gap * (runsInDay - 1)) / Math.max(1, runsInDay)));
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
	formatInt: (value: number) => string,
	formatPct: (value: number) => string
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
		facts.push({ label: 'Admitted', value: item.newRows === null ? null : formatInt(item.newRows) });
		facts.push({ label: 'Replaced', value: item.evictedRows === null ? null : formatInt(item.evictedRows) });
	} else if (plotKind === 'stored') {
		facts.push({
			label: 'Articles stored',
			swatch: 'var(--chart-measure)',
			value: item.rowsAfter === null
				? null
				: `${formatInt(item.rowsAfter)} / ${item.capacityRows === null ? 'Unknown' : formatInt(item.capacityRows)}`
		});
		facts.push({
			label: 'Newly admitted',
			swatch: 'var(--chart-published)',
			value: item.newRows === null ? null : `+${formatInt(item.newRows)}`
		});
		if (item.rowsAfter !== null && item.capacityRows !== null && item.capacityRows > 0) {
			facts.push({ label: 'Capacity filled', value: `${formatPct((item.rowsAfter / item.capacityRows) * 100)}%` });
		}
		if (item.storedBytes !== null) {
			facts.push({ label: 'Stored size', value: formatStorageBytes(item.storedBytes) });
		}
	} else if (plotKind === 'removed') {
		facts.push({ label: 'Removed', value: item.evictedRows === null ? null : formatInt(item.evictedRows) });
		facts.push({ label: 'Admitted', value: item.newRows === null ? null : formatInt(item.newRows) });
		if (item.partialRemovals) facts.push({ label: 'Partial count', value: 'Some runs reported no removal count' });
	} else if (plotKind === 'replaced') {
		facts.push({
			label: item.kind === 'run' ? 'Replaced in run' : 'Replaced on day',
			value: item.monthEvictedRows === null ? null : `${item.monthEvictedRows > 0 ? '+' : ''}${formatInt(item.monthEvictedRows)}`
		});
		facts.push({
			label: 'Month cumulative',
			value: item.monthReplacedAfter === null
				? null
				: `${formatInt(item.monthReplacedAfter)} / ${item.monthTargetRows === null ? 'Unknown' : formatInt(item.monthTargetRows)}`
		});
		if (item.monthReplacedAfter !== null && item.monthTargetRows !== null && item.monthTargetRows > 0) {
			facts.push({ label: 'Monthly goal met', value: `${formatPct((item.monthReplacedAfter / item.monthTargetRows) * 100)}%` });
		}
		if (item.monthReplacedAfter !== null && item.capacityRows !== null && item.capacityRows > 0) {
			facts.push({ label: 'Share of capacity', value: `${formatPct((item.monthReplacedAfter / item.capacityRows) * 100)}%` });
		}
	} else if (item.parts !== null) {
		const p = item.parts;
		facts.push({ label: 'Files assessed', value: formatInt(p.obs) });
		for (const series of CORPUS_YIELD_SERIES) {
			const count = p[series.key];
			if (series.optional && count === 0) continue;
			facts.push({
				label: series.label,
				swatch: `var(${series.token})`,
				value: `${formatInt(count)} (${formatPct((count / p.obs) * 100)}%)`
			});
		}
		if (item.truncatedCandidates !== null && item.truncatedCandidates > 0) {
			facts.push({ label: 'Eligible already truncated', value: formatInt(item.truncatedCandidates) });
		}
	} else {
		facts.push({
			label: 'Input not read',
			value: item.faultReason !== null ? corpusFaultLabels[item.faultReason] : corpusOutcomeLabels[item.status]
		});
	}
	return factsOf(heading, facts, 'Unknown');
}
