/** Draw the full selected sample and the preceding day's comparable score intervals. */
import { spaceValueTicks, valueAxis } from './axis';
import { linearAxis, type Axis, type Frame } from '../frame';
import { compareDrawIntervals, drawIntervals, SCORE_MAX, SCORE_MIN, type JudgeDraw } from '../../console/judge-draw';
import { PAIR_BUCKETS } from '../../console/judge-observations';
import { formatNumber, type NumberFormatConfig } from '../../number-format';

const FULL_SHARE = 100;
/** The displayed density unit is one hundredth of the similarity score scale. */
export const DRAW_DENSITY_UNIT = 0.01;

function scoreSpans(box: Frame, tailEnd: number | undefined, tailShare: number | null, tickCount: number) {
	const options = { zero: false, nice: false, tickCount };
	if (tailEnd !== undefined && tailEnd > SCORE_MIN && tailEnd < SCORE_MAX && tailShare !== null &&
		tailShare < (tailEnd - SCORE_MIN) / (SCORE_MAX - SCORE_MIN)) {
		const gap = box.labels.leading;
		const tailWidth = (box.innerWidth - gap) * tailShare;
		if (tailWidth >= box.labels.fontSize) {
			const end = box.left + tailWidth;
			return [
				linearAxis([SCORE_MIN, tailEnd], [box.left, end], options),
				linearAxis([tailEnd, SCORE_MAX], [end + gap, box.right], options)
			];
		}
	}
	return [linearAxis([SCORE_MIN, SCORE_MAX], [box.left, box.right], options)];
}

export function drawSliceDistribution(
	draw: JudgeDraw, assemblyFloor: number, box: Frame, tickCount: number, number_format: NumberFormatConfig,
	tailShare: number | null, previous: JudgeDraw | null = null
) {
	const { drawn, sampling } = draw;
	const records = drawIntervals(draw);
	if (records === null || !drawn || !box.innerWidth || !box.innerHeight) return null;
	const bands = PAIR_BUCKETS.flatMap((bucket) => {
		const parts = records.filter((slice) => slice.bucket === bucket);
		if (!parts.length) return [];
		return [{
			bucket, low: parts[0].low, high: parts[parts.length - 1].high,
			count: parts.reduce((sum, slice) => sum + slice.count, 0)
		}];
	});
	const lowerTail = bands.find((band) => band.bucket === 'fully_dissimilar' && band.low === SCORE_MIN);
	const spans = scoreSpans(box, lowerTail?.high, tailShare, tickCount);
	const [first, focus = first] = spans;
	const tail = first === focus ? null : {
		start: box.left, end: first.scale(first.domain[1]), next: focus.scale(focus.domain[0])
	};
	const scale = (score: number) => (score < focus.domain[0] ? first : focus).scale(score);
	const density = (count: number, total: number, low: number, high: number) =>
		(FULL_SHARE * count / total) * DRAW_DENSITY_UNIT / (high - low);
	const previousTotal = previous?.drawn;
	const prior = previous && previousTotal ? drawIntervals(previous) : null;
	const comparison = prior === null || !previousTotal ? null : compareDrawIntervals(records, prior)?.map((slice) => ({
		...slice, density: density(slice.previous, previousTotal, slice.low, slice.high)
	})) ?? null;
	const guides = [];
	if (draw.bounds !== null) {
		guides.push({ edge: 'lower', label: sampling ? 'Lower sampling center' : 'Historical lower threshold',
			value: sampling?.lowerAnchor ?? draw.bounds.lower });
		if (draw.bounds.upper !== assemblyFloor) {
			guides.push({ edge: 'upper', label: sampling ? 'Saved upper sampling center' : 'Historical upper threshold',
				value: draw.bounds.upper });
		}
	}
	guides.push({ edge: 'floor', label: 'Current Assembly merge floor', value: assemblyFloor });
	const shown = records.map((slice) => ({
		...slice, density: density(slice.count, drawn, slice.low, slice.high)
	}));
	const heights = [...shown, ...(comparison ?? [])].map((slice) => slice.density);
	if (heights.some((value) => !Number.isFinite(value))) return null;
	const y = valueAxis([0, ...heights], box, {
		along: 'y', ticks: tickCount, number_format,
		format: (value) => `${formatNumber(value, number_format, { si: false })}%`
	});
	const tick = (axis: Axis, value: number) => ({
		value, at: axis.scale(value), text: formatNumber(value, number_format, { si: false })
	});
	const ticks = spaceValueTicks([
		...(tail === null ? [] : [tick(first, SCORE_MIN)]),
		...[...new Set([focus.domain[0], ...focus.ticks, SCORE_MAX])].map((value) => tick(focus, value))
	], box, 'x');
	const bounds = (low: number, high: number) => {
		const axis = low < focus.domain[0] ? first : focus;
		return { start: axis.scale(low), end: axis.scale(high) };
	};
	let compared = 0;
	const bars = shown.map((slice) => {
		while (comparison?.[compared] && comparison[compared].high <= slice.low) compared++;
		const top = y.scale(slice.density);
		return { ...slice, ...bounds(slice.low, slice.high), top, height: box.bottom - top,
			comparison: comparison?.[compared] ?? null };
	});
	const trace = comparison === null ? [] : spans.map((axis) => comparison.flatMap((slice) => {
		const low = Math.max(axis.domain[0], slice.low), high = Math.min(axis.domain[1], slice.high);
		if (low >= high) return [];
		const at = y.scale(slice.density);
		return [{ x: axis.scale(low), y: at }, { x: axis.scale(high), y: at }];
	}));
	const coarsened = comparison !== null && (comparison.length < records.length || comparison.length < (prior?.length ?? 0));
	return { bands: bands.map((band) => ({ ...band, ...bounds(band.low, band.high) })), tail, y, ticks, bars, trace, coarsened,
		guides: guides.map((guide) => ({ ...guide, at: scale(guide.value) })) };
}
