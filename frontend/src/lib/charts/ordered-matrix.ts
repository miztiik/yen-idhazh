/** How many columns and square pixel cells pack a fixed ordered matrix into one day slot? */

export interface OrderedMatrixOptions {
	readonly maxCellPx?: number;
	readonly minCellPx?: number;
	readonly narrowCellPx?: number;
	readonly maxRows?: number;
}

export interface OrderedMatrixGeometry {
	readonly cols: number;
	readonly rows: number;
	readonly cellPx: number;
	readonly gapPx: number;
	readonly widthPx: number;
}

/** Compute deterministic left-to-right, top-to-bottom matrix geometry for `0..count - 1` items. */
export function orderedMatrixLayout(
	slotWidthPx: number,
	count: number,
	options: OrderedMatrixOptions = {}
): OrderedMatrixGeometry {
	const target = Math.max(1, Math.floor(count));
	const maxCellPx = options.maxCellPx ?? 10;
	const minCellPx = options.minCellPx ?? 5;
	const narrowCellPx = options.narrowCellPx ?? 4;
	const maxSubCols = target <= 6 ? 2 : target <= 12 ? 3 : 4;
	const maxRows = options.maxRows ?? Math.max(4, Math.ceil(target / maxSubCols));
	const minWantedCols = target >= 4 ? 2 : 1;
	const pad = slotWidthPx >= 22 ? 5 : 2;
	const available = Math.max(4, slotWidthPx - pad);

	for (let cell = maxCellPx; cell >= minCellPx; cell -= 1) {
		const gap = cell >= 8 ? 2 : 1.5;
		const fitCols = Math.floor((available + gap) / (cell + gap));
		if (fitCols >= minWantedCols) {
			const cols = Math.min(target, Math.min(maxSubCols, fitCols));
			const rows = Math.ceil(target / cols);
			if (rows <= maxRows || cell === minCellPx) {
				return {
					cols,
					rows,
					cellPx: cell,
					gapPx: gap,
					widthPx: cols * cell + Math.max(0, cols - 1) * gap
				};
			}
		}
	}

	const cols = Math.min(target, Math.max(1, Math.min(maxSubCols, Math.floor((available + 1) / (narrowCellPx + 1)))));
	const rows = Math.ceil(target / cols);
	return {
		cols,
		rows,
		cellPx: narrowCellPx,
		gapPx: 1,
		widthPx: cols * narrowCellPx + Math.max(0, cols - 1)
	};
}
