/** Join adjacent measured positions without moving samples or adding extrema. */
import { area, curveMonotoneX, line } from 'd3-shape';

export interface TrendPoint {
	x: number;
	y: number;
}

function hasNeighbour(slots: readonly (TrendPoint | null)[], index: number): boolean {
	return (slots[index - 1] ?? null) !== null || (slots[index + 1] ?? null) !== null;
}

const joined = (point: TrendPoint | null, index: number, slots: readonly (TrendPoint | null)[]) =>
	point !== null && hasNeighbour(slots, index);

const draw = line<TrendPoint | null>()
	.curve(curveMonotoneX)
	.defined(joined)
	// D3 calls the coordinate accessors only for defined points.
	.x((point) => point!.x)
	.y((point) => point!.y);

/** Slots are in x order; null breaks the path and isolated samples are dots only. */
export function measuredTrendPath(slots: readonly (TrendPoint | null)[]): string {
	return draw(slots) ?? '';
}

/** The fill from a measured line down to the baseline, on the same curve and with the same breaks. */
export function measuredTrendArea(slots: readonly (TrendPoint | null)[], baseline: number): string {
	return area<TrendPoint | null>().curve(curveMonotoneX).defined(joined)
		.x((point) => point!.x).y0(baseline).y1((point) => point!.y)(slots) ?? '';
}

/** Keep a dot at rest where no segment reaches the reading. */
export function measuredTrendPoints<Point extends TrendPoint>(slots: readonly (Point | null)[]): (Point & { alone: boolean })[] {
	return slots.flatMap((point, index) => point === null ? [] : [{ ...point, alone: !hasNeighbour(slots, index) }]);
}
