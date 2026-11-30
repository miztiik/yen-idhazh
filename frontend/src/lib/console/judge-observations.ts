/** What did the judge record for this digest, without joining different attempts? */
import type { LedgerReach, Row } from '../data/ledger';
import { isDay } from '../data/slice-shapes';
import { daysBetween, type TimeWindow } from '../charts/viewport';
import type { RuleChange } from '../charts/d3/model-rule';
import { formatNumber, MAX_SIGNIFICANT_DIGITS, type NumberFormatConfig } from '../number-format';
import { compareRuns } from './queries/shared';
import type { Range } from './queries/window';
import { unavailableDaysOf, type Answer } from './voices/record';

export interface JudgeIdentity {
	readonly date: string;
	readonly run: string;
	readonly attempt: number;
}

export interface JudgeReading {
	readonly identity: JudgeIdentity;
	readonly cells: Row;
}

export function judgeRange(window: TimeWindow, reach: LedgerReach): Range | null {
	if (reach.state !== 'ok') return null;
	const from = window.start > reach.first ? window.start : reach.first;
	const to = window.end < reach.through ? window.end : reach.through;
	return from > to ? null : { from, to, days: daysBetween(from, to), asked: daysBetween(window.start, window.end) };
}

export function judgeIdentity(row: Record<string, unknown>): JudgeIdentity | null {
	const { date, run_id: run, attempt } = row;
	if (typeof date !== 'string' || !isDay(date) || typeof run !== 'string' ||
		typeof attempt !== 'number' || !Number.isSafeInteger(attempt) || attempt < 1) return null;
	const runDay = /^(\d{4}-\d{2}-\d{2})-\d+$/.exec(run)?.[1];
	return runDay !== undefined && isDay(runDay) ? { date, run, attempt } : null;
}

export function latestJudgeReadings(rows: readonly Row[]): ReadonlyMap<string, JudgeReading> {
	const latest = new Map<string, JudgeReading>();
	let unidentified = 0;
	for (const cells of rows) {
		const identity = judgeIdentity(cells);
		if (identity === null) { unidentified++; continue; }
		const prior = latest.get(identity.date)?.identity;
		const order = prior === undefined ? 1 : compareRuns(identity.run, prior.run);
		if (order > 0 || (order === 0 && prior !== undefined && identity.attempt > prior.attempt)) {
			latest.set(identity.date, { identity, cells });
		}
	}
	if (unidentified > 0) console.warn(`[judgement] ${unidentified} threshold-history rows had no usable date, run and attempt.`);
	return latest;
}

export function recordedJudgeModel(reading: JudgeReading | undefined): string | null {
	const value = reading?.cells.judge_model;
	return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) ? value : null;
}

export function judgeModelRule(calendar: readonly string[], readings: ReadonlyMap<string, JudgeReading>) {
	const changes: RuleChange[] = [];
	let previous: string | null = null;
	for (const date of calendar) {
		const model = recordedJudgeModel(readings.get(date));
		if (model === null) continue;
		if (previous !== null && previous !== model) {
			changes.push({ date, kind: 'settings', words: `Judge model: ${previous} to ${model}` });
		}
		previous = model;
	}
	return { changes, note: null };
}

export function exactJudgeDay(rows: readonly Row[], identity: JudgeIdentity): Row | null {
	return rows.find((row) => matchesJudgeAttempt(row, identity)) ?? null;
}

export function matchesJudgeAttempt(row: Row, identity: JudgeIdentity): boolean {
	return row.date === identity.date && row.run_id === identity.run && row.attempt === identity.attempt;
}

export function selectedJudgeDate(calendar: readonly string[], held: string | null, readings: ReadonlyMap<string, JudgeReading>): string | null {
	if (held !== null && calendar.includes(held)) return held;
	return calendar.findLast((date) => readings.has(date)) ?? calendar.at(-1) ?? null;
}

export function judgeDayAbsence(
	date: string | null, answer: Answer, reach: LedgerReach | null, unrecorded = 'Not recorded.'
): string {
	if (answer === 'pending') return 'Loading chart data...';
	if (answer.state === 'unreachable' || (date !== null && unavailableDaysOf(answer, [date]).length > 0)) return 'Did not arrive.';
	if (answer.state === 'missing' || (date !== null && reach?.state === 'ok' && date > reach.through)) return 'Not published yet.';
	return unrecorded;
}

export function judgeNumber(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function judgeShare(numerator: number | null, denominator: number | null, config: NumberFormatConfig): string | null {
	return numerator !== null && denominator !== null && denominator > 0
		? `${formatNumber(100 * numerator / denominator, config, { si: false })}%` : null;
}

export function judgeCount(value: unknown): number | null {
	const number = judgeNumber(value);
	return number !== null && Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function total(parts: readonly (number | null)[]): number | null {
	return parts.some((part) => part === null) ? null : parts.reduce<number>((sum, part) => sum + (part ?? 0), 0);
}

export function judgeCutoff(cells: Row) {
	const tp = judgeCount(cells.sample_tp), fp = judgeCount(cells.sample_fp);
	const fn = judgeCount(cells.sample_fn), tn = judgeCount(cells.sample_tn);
	return { tp, fp, fn, tn, binary: total([tp, fp, fn, tn]), predicted: total([tp, fp]), judgeYes: total([tp, fn]) };
}

export function judgeCoverage(cells: Row) {
	const drawn = judgeCount(cells.pairs_drawn), returned = judgeCount(cells.pairs_returned);
	const { binary } = judgeCutoff(cells);
	const other = returned !== null && binary !== null && binary <= returned ? returned - binary : null;
	const lost = drawn !== null && returned !== null && returned <= drawn ? drawn - returned : null;
	return { drawn, returned, binary, other, lost, stack: other !== null && lost !== null ? [binary, other, lost] : null };
}

export const SAMPLE_STATUS = {
	measured: null,
	not_filed: 'Not measured: no verdict batch was filed for this attempt.',
	draw_mismatch: 'Not measured: the draw and the filed verdicts did not match.'
} as const;

export const DRIFT_STATUS = {
	measured: null,
	no_histogram: 'Not measured: no eligible pairs score pool histogram was recorded.',
	empty_pool: 'Not measured: the eligible score pool was empty.',
	insufficient_baseline: 'Not measured: too few comparable baseline days.'
} as const;

export const PROBABILITY_STATUS = {
	measured: null,
	no_reference_fit: 'Not measured: No comparable prior fit.',
	no_eligible_pairs: "Not measured: No new agreed pairs in the prior fit's score range."
} as const;

export function judgeStatus(cell: Row[string] | undefined, names: Readonly<Record<string, string | null>>): string {
	if (cell == null) return 'Not recorded.';
	if (typeof cell !== 'string' || !Object.hasOwn(names, cell)) return 'Did not arrive as a recognized reading.';
	return names[cell] ?? 'Not measured: the saved reading is unavailable.';
}

export function judgeObject(value: unknown): Record<string, unknown> | null {
	return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function judgeCompact(cell: Row[string] | undefined): Record<string, unknown> | null {
	if (typeof cell !== 'string') return null;
	try { return judgeObject(JSON.parse(cell)); }
	catch (error) {
		if (!(error instanceof SyntaxError)) throw error;
		return null; // The panel names unusable saved evidence, rather than claiming zero.
	}
}

export const PAIR_BUCKETS = ['fully_dissimilar', 'lower_thin', 'middle_coarse', 'upper_thin', 'fully_similar'] as const;
export type PairBucket = (typeof PAIR_BUCKETS)[number];

export interface DrawSlice {
	bucket: PairBucket;
	low: number;
	high: number;
}

export function judgeSlice(value: unknown): DrawSlice | null {
	const entry = judgeObject(value);
	if (entry === null) return null;
	const bucket = PAIR_BUCKETS.find((name) => name === entry.bucket);
	const low = judgeNumber(entry.low), high = judgeNumber(entry.high);
	return bucket !== undefined && low !== null && high !== null && low >= -1 && high <= 1 && low < high
		? { bucket, low, high } : null;
}

export interface SliceOutcome extends DrawSlice {
	drawn: number;
	yes: number;
	no: number;
	unclear: number;
	split: number;
	refused: number;
}

export function judgeSlices(cell: Row[string] | undefined): SliceOutcome[] | null {
	const saved = judgeCompact(cell);
	if (!Array.isArray(saved?.slices)) return null;
	const slices: SliceOutcome[] = [];
	for (const entry of saved.slices) {
		const row = judgeObject(entry), slice = judgeSlice(entry);
		if (row === null || slice === null) return null;
		const drawn = judgeCount(row.drawn), yes = judgeCount(row.yes), no = judgeCount(row.no);
		const unclear = judgeCount(row.unclear), split = judgeCount(row.split), refused = judgeCount(row.refused);
		const available = judgeCount(row.available);
		if ((slices.at(-1)?.high ?? -1) > slice.low || drawn === null || drawn === 0 ||
			available === null || drawn > available || yes === null || no === null ||
			unclear === null || split === null || refused === null || yes + no + unclear + split + refused > drawn) return null;
		slices.push({ ...slice, drawn, yes, no, unclear, split, refused });
	}
	return slices;
}

export function judgeDriftBaseline(cell: Row[string] | undefined) {
	const row = judgeCompact(cell);
	if (!Array.isArray(row?.sources)) return null;
	const required = judgeCount(row.required_days);
	const days: string[] = [];
	for (const source of row.sources) {
		const date = judgeObject(source)?.date;
		if (typeof date !== 'string' || !isDay(date)) return null;
		days.push(date);
	}
	return required === null ? null : { first: days.at(-1), last: days[0], days: days.length, required };
}

export function judgeProbabilityEvidence(cell: Row[string] | undefined) {
	const row = judgeCompact(cell);
	if (row === null) return null;
	const { source_date, source_run_id } = row;
	const pairs = judgeCount(row.pairs), yes = judgeCount(row.yes), bins = judgeCount(row.bins);
	if (typeof source_date !== 'string' || !isDay(source_date) || typeof source_run_id !== 'string' ||
		pairs === null || yes === null || yes > pairs || bins === null) return null;
	return { date: source_date, run: source_run_id, pairs, yes, bins };
}

const VERDICTS = ['YES', 'NO', 'UNCLEAR'] as const;
export type Verdict = (typeof VERDICTS)[number];
export function verdictOf(cell: unknown): Verdict | null {
	return VERDICTS.find((verdict) => verdict === cell) ?? null;
}

export function psiInterpretation(value: number, low: number, high: number): string {
	if (value < low) return 'No significant drift';
	if (value <= high) return 'Moderate drift (investigation needed)';
	return 'Significant drift (retrain or re-calibrate)';
}

export function judgeDecimal(value: number, config: NumberFormatConfig): string {
	return formatNumber(value, { ...config, significant_digits: MAX_SIGNIFICANT_DIGITS }, { si: false });
}

export function psiNumber(value: number, low: number, high: number, config: NumberFormatConfig): string {
	// Print the configured boundary as-is and never round a nearby point across or onto it.
	for (let digits = config.significant_digits; digits <= MAX_SIGNIFICANT_DIGITS; digits++) {
		const rounded = Number(value.toPrecision(digits));
		if (Math.sign(rounded - low) === Math.sign(value - low) &&
			Math.sign(rounded - high) === Math.sign(value - high)) {
			return formatNumber(value, { ...config, significant_digits: digits }, { si: false });
		}
	}
	return judgeDecimal(value, config);
}
