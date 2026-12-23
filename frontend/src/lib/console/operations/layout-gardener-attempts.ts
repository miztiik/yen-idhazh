/** How much room does each UTC day need to keep every attempt individually readable? */
import { orderedMatrixLayout } from '../../charts/ordered-matrix.ts';

// Keep a two-column shard matrix legible before trading screen width for scrolling.
const SMALLEST_MATRIX_SLOT = 22;

export function layoutGardenerAttempts(viewWidth: number, shards: number, attempts: readonly number[]) {
	const sizes = attempts.map((count) => Math.max(1, count));
	const slots = sizes.reduce((sum, count) => sum + count, 0);
	const matrix = orderedMatrixLayout(Math.max(SMALLEST_MATRIX_SLOT, viewWidth / Math.max(1, slots)), shards);
	const pitch = Math.ceil(matrix.widthPx + matrix.gapPx * 3);
	const padding = Math.ceil(matrix.gapPx * 2);
	const minimum = slots * pitch + sizes.length * padding;
	const spare = Math.max(0, viewWidth - minimum) / Math.max(1, sizes.length);
	let edge = 0;
	const days = sizes.map((count) => {
		const width = count * pitch + padding + spare;
		const center = edge + width / 2;
		edge += width;
		return { width, center };
	});
	return { matrix, pitch, days, width: edge };
}
