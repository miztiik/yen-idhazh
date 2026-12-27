/** The parts of the vendored voice engine this site calls. */
export type PdnEngine = {
	readonly cfg: { readonly text: { readonly max_pos: number } };
	synth(ids: Int32Array, speed?: number): Float32Array;
};
export function relaxedSimdSupported(): boolean;
export function createEngine(
	pdn: Uint8Array,
	options: { wasm: Uint8Array; relaxed: boolean; warmup?: boolean }
): Promise<PdnEngine>;
