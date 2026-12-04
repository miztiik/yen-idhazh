/** Join adjacent measured positions without moving samples or adding extrema. */
import { curveMonotoneX, line } from 'd3-shape';

export interface TrendPoint {
	x: number;
	y: number;
}

const draw = line<TrendPoint | null>()
	.curve(curveMonotoneX)
	.defined((point, index, slots) => point !== null &&
		((slots[index - 1] ?? null) !== null || (slots[index + 1] ?? null) !== null))
	// D3 calls the coordinate accessors only for defined points.
	.x((point) => point!.x)
	.y((point) => point!.y);

/** Slots are in x order; null breaks the path and isolated samples are dots only. */
export function measuredTrendPath(slots: readonly (TrendPoint | null)[]): string {
	return draw(slots) ?? '';
}
