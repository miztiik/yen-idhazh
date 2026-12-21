/** What was actually drawn, and which recorded score bounds were in force? */
import type { Row } from '../data/slice-shapes';
import {
	judgeCompact, judgeCount, judgeCoverage, judgeCutoff, judgeIdentity, judgeNumber, judgeObject, judgeSlice,
	judgeSlices, matchesJudgeAttempt, PAIR_BUCKETS, type DrawSlice, type SliceOutcome
} from './judge-observations';

export const SCORE_MIN = -1;
export const SCORE_MAX = 1;
const DRAW_SAMPLING_VERSION = '2026-11-29';

export function judgeScore(value: unknown): number | null {
	const n = judgeNumber(value);
	return n !== null && n >= SCORE_MIN && n <= SCORE_MAX ? n : null;
}

export function sliceParts(slice: SliceOutcome) {
	const { yes, no, unclear, split, refused, drawn } = slice;
	return { yes, no, unclear, split, refused, missing: drawn - yes - no - unclear - split - refused };
}

export interface DrawBounds {
	readonly lower: number;
	readonly upper: number;
}

export function drawBounds(lower: unknown, upper: unknown): DrawBounds | null {
	const lo = judgeScore(lower), hi = judgeScore(upper);
	return lo !== null && hi !== null && lo < hi ? { lower: lo, upper: hi } : null;
}

function drawSamplingOf(row: Row | null) {
	const saved = judgeCompact(row?.draw_sampling);
	if (row === null || saved === null) return null;
	const { version, merge_floor, lower_threshold, lower_anchor, half_width, pair_budget, slices, feedback_source } = saved;
	const identity = judgeIdentity(saved);
	const bounds = drawBounds(lower_threshold, merge_floor);
	const anchor = judgeScore(lower_anchor), half = judgeScore(half_width), budget = judgeCount(pair_budget);
	if (version !== DRAW_SAMPLING_VERSION || identity === null || !matchesJudgeAttempt(row, identity) ||
		identity.run.slice(0, 10) < identity.date ||
		bounds === null || anchor === null || half === null || half <= 0 ||
		budget === null || budget === 0 || !Array.isArray(slices) || slices.length > budget + PAIR_BUCKETS.length ||
		feedback_source != null && !priorFeedback(feedback_source, identity.date)) return null;
	const grid: DrawSlice[] = [];
	for (const entry of slices) {
		const slice = judgeSlice(entry), prior = grid.at(-1);
		if (slice === null || prior && (prior.high !== slice.low ||
			PAIR_BUCKETS.indexOf(prior.bucket) > PAIR_BUCKETS.indexOf(slice.bucket))) return null;
		grid.push(slice);
	}
	const first = grid[0], last = grid.at(-1);
	const lower = grid.filter((slice) => slice.bucket === 'lower_thin');
	const upper = grid.filter((slice) => slice.bucket === 'upper_thin');
	if (first?.low !== SCORE_MIN || last?.high !== SCORE_MAX ||
		first.bucket !== 'fully_dissimilar' || last.bucket !== 'fully_similar' ||
		!lower.length || !upper.length || !(lower[0].low < anchor && anchor <= bounds.lower &&
			bounds.lower < lower[lower.length - 1].high) ||
		!(upper[0].low < bounds.upper && bounds.upper < upper[upper.length - 1].high)) return null;
	return { bounds, lowerAnchor: anchor, budget, slices: grid };
}

function priorFeedback(value: unknown, date: string): boolean {
	const source = judgeObject(value);
	const identity = source === null ? null : judgeIdentity(source);
	return identity !== null && identity.run.slice(0, 10) >= identity.date && identity.date < date;
}

export function drawOf(row: Row | null) {
	const learned = drawBounds(row?.lower_threshold_before, row?.upper_threshold_before);
	const decided = drawBounds(row?.lower_threshold_after, row?.upper_threshold_after);
	const drawn = judgeCount(row?.pairs_drawn), returned = judgeCount(row?.pairs_returned);
	const saved = row?.sample_status === 'measured' ? judgeSlices(row.slice_outcomes) : null;
	const sampling = drawSamplingOf(row);
	const invalidSampling = row?.draw_sampling != null && (sampling === null || (drawn ?? 0) > sampling.budget);
	const bounds = invalidSampling ? null : sampling?.bounds ?? learned;
	const grid = sampling === null ? null : new Map(sampling.slices.map((slice) => [slice.low, slice]));
	const slices = !invalidSampling && saved !== null && saved.every((slice) => {
		if (grid === null) return true;
		const declared = grid.get(slice.low);
		return declared?.bucket === slice.bucket && declared.high === slice.high;
	}) &&
		saved.reduce((n, slice) => n + slice.drawn, 0) === drawn &&
		saved.reduce((n, slice) => n + slice.drawn - sliceParts(slice).missing, 0) === returned ? saved : null;
	return { bounds, learned, decided, drawn, returned, slices, sampling, invalidSampling };
}

export type JudgeDraw = ReturnType<typeof drawOf>;

export function drawIntervals(draw: JudgeDraw) {
	if (draw.slices === null) return null;
	const counts = new Map(draw.slices.map((slice) => [slice.low, slice.drawn]));
	return (draw.sampling?.slices ?? draw.slices).map(({ bucket, low, high }) => ({
		bucket, low, high, count: counts.get(low) ?? 0
	}));
}

type DrawInterval = NonNullable<ReturnType<typeof drawIntervals>>[number];

/** Compare only intervals both attempts can account for without splitting a saved count. */
export function compareDrawIntervals(current: readonly DrawInterval[], previous: readonly DrawInterval[]) {
	const complete = (slices: readonly DrawInterval[]) =>
		slices[0]?.low === SCORE_MIN && slices.at(-1)?.high === SCORE_MAX
		&& slices.every((slice, i) => i === 0 || slices[i - 1].high === slice.low);
	if (!complete(current) || !complete(previous)) return null;
	const comparison = [];
	let low = SCORE_MIN, a = 0, b = 0, drawn = 0, prior = 0;
	while (a < current.length && b < previous.length) {
		const left = current[a], right = previous[b];
		if (left.high <= right.high) { drawn += left.count; a++; }
		if (right.high <= left.high) { prior += right.count; b++; }
		if (left.high !== right.high) continue;
		comparison.push({ low, high: left.high, drawn, previous: prior });
		low = left.high;
		drawn = prior = 0;
	}
	return comparison.length > 1 ? comparison : null;
}

export function drawCoverageByOutcome(summary: Row, detail: Row | null) {
	const { drawn, returned, lost } = judgeCoverage(summary);
	if (drawn === null || returned === null || lost === null) return null;
	const draw = drawOf(detail);
	if (draw.slices !== null && draw.drawn === drawn && draw.returned === returned) {
		const parts = { yes: 0, no: 0, unclear: 0, split: 0, refused: 0, missing: lost, unclassified: 0 };
		for (const { yes, no, split, unclear, refused } of draw.slices) {
			parts.yes += yes;
			parts.no += no;
			parts.unclear += unclear;
			parts.split += split;
			parts.refused += refused;
		}
		return parts;
	}
	const { binary, judgeYes, fp, tn } = judgeCutoff(summary);
	const known = binary !== null && binary <= returned && judgeYes !== null && fp !== null && tn !== null;
	return {
		yes: known ? judgeYes : null, no: known ? fp + tn : null, unclear: null, split: null, refused: null, missing: lost,
		unclassified: returned - (known ? binary : 0)
	};
}
