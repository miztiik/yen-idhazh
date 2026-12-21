/** Compute clamped SVG upper-corner rounding for vertical bars with a flat square baseline. */

export const DEFAULT_BAR_TOP_RADIUS_PX = 6;
const MIN_ROUND_WIDTH_PX = 4;
const MIN_ROUND_HEIGHT_PX = 2;

/** Clamp upper-corner radius to `min(radiusPx, barWidth / 2, segHeight)`; return 0 below threshold. */
export function roundBarTopRadius(
	barWidth: number,
	segHeight: number,
	radiusPx: number = DEFAULT_BAR_TOP_RADIUS_PX
): number {
	if (
		!Number.isFinite(barWidth) ||
		!Number.isFinite(segHeight) ||
		!Number.isFinite(radiusPx) ||
		radiusPx <= 0 ||
		barWidth < MIN_ROUND_WIDTH_PX ||
		segHeight < MIN_ROUND_HEIGHT_PX
	) {
		return 0;
	}
	const clamped = Math.min(radiusPx, barWidth / 2, segHeight);
	return clamped <= 0.25 ? 0 : clamped;
}

/** SVG path for a vertical bar with rounded upper corners and a flat square baseline. */
export function roundBarTopPath(
	x: number,
	y: number,
	width: number,
	height: number,
	radiusPx: number = DEFAULT_BAR_TOP_RADIUS_PX
): string {
	const r = roundBarTopRadius(width, height, radiusPx);
	if (r <= 0) return `M${x},${y + height}V${y}H${x + width}V${y + height}Z`;
	return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}
