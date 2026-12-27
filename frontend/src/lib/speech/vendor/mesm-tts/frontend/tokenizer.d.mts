/** The parts of the vendored phoneme tokenizer this site calls. */
export function loadTokenizer(source: unknown): Promise<void>;
export function tokenize(phonemes: string): Int32Array;
