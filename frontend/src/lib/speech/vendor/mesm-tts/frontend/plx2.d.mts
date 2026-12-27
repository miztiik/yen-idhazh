/** The parts of the vendored compact lexicon this site calls. */
export type Plx2Lex = {
	get(word: string): unknown;
	has(word: string): boolean;
	raw(word: string): unknown;
};
export function parsePlx2(bytes: Uint8Array, options?: { wasmBytes?: Uint8Array }): Plx2Lex;
