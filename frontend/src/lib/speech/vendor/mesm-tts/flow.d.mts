/** The parts of the vendored sentence joiner this site calls. */
export type Join = { gapScale: number; leadKeepS: number; leadKeep: number };
export function normJoin(join: { gap_scale: number; lead_keep_s: number } | null): Join | null;
export function joinStream(
	index: number,
	chunks: Iterable<Float32Array>,
	join: Join | null,
	isLast: () => Promise<boolean>
): AsyncGenerator<Float32Array, void>;
