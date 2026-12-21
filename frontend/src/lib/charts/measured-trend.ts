/** Join adjacent measured positions without moving samples or adding extrema. */
import { curveMonotoneX, line } from 'd3-shape';

export interface TrendPoint {
	x: number;
	y: number;
}

function hasNeighbour(slots: readonly (TrendPoint | null)[], index: number): boolean {
	return (slots[index - 1] ?? null) !== null || (slots[index + 1] ?? null) !== null;
}

const draw = line<TrendPoint | null>()
	.curve(curveMonotoneX)
	.defined((point, index, slots) => point !== null && hasNeighbour(slots, index))
	// D3 calls the coordinate accessors only for defined points.
	.x((point) => point!.x)
	.y((point) => point!.y);

/** Slots are in x order; null breaks the path and isolated samples are dots only. */
export function measuredTrendPath(slots: readonly (TrendPoint | null)[]): string {
	return draw(slots) ?? '';
}

/** Keep a dot at rest where no segment reaches the reading. */
export function measuredTrendPoints<Point extends TrendPoint>(slots: readonly (Point | null)[]): (Point & { alone: boolean })[] {
	return slots.flatMap((point, index) => point === null ? [] : [{ ...point, alone: !hasNeighbour(slots, index) }]);
}
