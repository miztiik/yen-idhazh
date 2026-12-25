/** Which run columns a candle chart draws so each candle stays wide enough to read. */

/** The newest page of columns at least `minSlotPx` wide, or the page holding the pinned column. Pages stay full. */
export function slotWindow(length: number, plotWidth: number, minSlotPx: number, pinned: number | null) {
	const size = Math.max(1, Math.floor(plotWidth / minSlotPx));
	const pageEnd = length - (pinned === null ? 0 : Math.floor((length - 1 - pinned) / size) * size);
	const start = Math.max(0, pageEnd - size);
	return { start, end: Math.min(length, start + size) };
}
