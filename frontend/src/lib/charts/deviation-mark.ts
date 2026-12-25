/** What does the mark for a reading far from its baseline look like, and where does it sit? */
export type DeviationSide = 'high' | 'low';

const GAP = 7.5;
const HALF_WIDTH = 4.1;
const TIP = 3.8;
const BASE = 3.2;
const INSET = 4;

/** The two shapes at text size, on a 12 by 12 box, for a legend or a hover line. */
export const DEVIATION_ICON: Readonly<Record<DeviationSide, string>> = {
	high: 'M6,1.5L10.8,9.8L1.2,9.8Z',
	low: 'M6,10.5L10.8,2.2L1.2,2.2Z'
};

export const DEVIATION_PAINT: Readonly<Record<DeviationSide, string>> = {
	high: 'var(--chart-run-warning)',
	low: 'var(--chart-thermal-ice)'
};

/** A triangle pointing the way the reading went, beside its dot and kept inside the plot. */
export function deviationMarkPath(
	x: number, y: number, side: DeviationSide, top: number, bottom: number
): string {
	const up = side === 'high';
	const centre = Math.min(bottom - INSET, Math.max(top + INSET, up ? y - GAP : y + GAP));
	const tip = up ? centre - TIP : centre + TIP;
	const base = up ? centre + BASE : centre - BASE;
	return `M${x},${tip}L${x + HALF_WIDTH},${base}L${x - HALF_WIDTH},${base}Z`;
}
