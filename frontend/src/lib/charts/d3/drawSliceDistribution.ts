/** Draw saved score intervals with area proportional to their share of all draws. */
import { spaceValueTicks, valueAxis } from './axis';
import { linearAxis, type Frame } from '../frame';
import { SCORE_MAX, SCORE_MIN, type JudgeDraw } from '../../console/judge-draw';
import { PAIR_BUCKETS } from '../../console/judge-observations';
import { formatNumber, type NumberFormatConfig } from '../../number-format';

const FULL_SHARE = 100;

export function drawSliceDistribution(
	draw: JudgeDraw, assemblyFloor: number, box: Frame, tickCount: number, number_format: NumberFormatConfig
) {
	const { slices, drawn, sampling } = draw;
	if (slices === null || !drawn || !box.innerWidth || !box.innerHeight) return null;
	const counts = new Map(slices.map((slice) => [slice.low, slice.drawn]));
	const records = (sampling?.slices ?? slices).map((slice) => ({
		...slice, count: counts.get(slice.low) ?? 0
	}));
	const bands = PAIR_BUCKETS.flatMap((bucket) => {
		const parts = records.filter((slice) => slice.bucket === bucket);
		if (!parts.length) return [];
		return [{
			bucket, low: parts[0].low, high: parts[parts.length - 1].high,
			count: parts.reduce((sum, slice) => sum + slice.count, 0)
		}];
	});
	const lowerTail = bands.find((band) => band.bucket === 'fully_dissimilar');
	const omitted = lowerTail && lowerTail.high <= assemblyFloor && lowerTail.count < drawn ? lowerTail : null;
	const low = omitted?.high ?? SCORE_MIN;
	const x = linearAxis([low, SCORE_MAX], [box.left, box.right], { zero: false, nice: false, tickCount });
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
	const shown = records.filter((slice) => slice.low >= low).map((slice) => ({
		...slice, density: (FULL_SHARE * slice.count / drawn) / (slice.high - slice.low)
	}));
	if (shown.some((slice) => !Number.isFinite(slice.density))) return null;
	const y = valueAxis([0, ...shown.map((slice) => slice.density)], box, {
		along: 'y', ticks: tickCount, number_format
	});
	const ticks = spaceValueTicks([low, ...x.ticks.filter((n) => low < n && n < SCORE_MAX), SCORE_MAX]
		.map((value) => ({ value, at: x.scale(value), text: formatNumber(value, number_format, { si: false }) })), box, 'x');
	const bars = shown.map((slice) => {
		const start = x.scale(slice.low), end = x.scale(slice.high), top = y.scale(slice.density);
		return { ...slice, start, end, top, height: box.bottom - top };
	});
	return { bands: bands.filter((band) => band !== omitted), omitted, low, x, y, ticks, bars,
		guides: guides.map((guide) => ({ ...guide, at: guide.value >= low ? x.scale(guide.value) : null })) };
}
