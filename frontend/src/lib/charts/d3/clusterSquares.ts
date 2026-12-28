/** Where does each report's square sit in a story cluster's row, wrapping where the row is full? */
export interface SquareOptions {
	width: number;
	size: number;
	gap: number;
}

export interface SquareRow {
	height: number;
	squares: { x: number; y: number }[];
}

export function clusterSquares(count: number, options: SquareOptions): SquareRow {
	const { width, size, gap } = options;
	const perLine = Math.max(1, Math.floor((width + gap) / (size + gap)));
	const squares = Array.from({ length: count }, (_, at) => ({
		x: (at % perLine) * (size + gap), y: Math.floor(at / perLine) * (size + gap)
	}));
	const lines = Math.max(1, Math.ceil(count / perLine));
	return { height: lines * (size + gap) - gap, squares };
}
