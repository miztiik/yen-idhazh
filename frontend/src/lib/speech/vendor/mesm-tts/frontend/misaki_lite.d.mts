/** The parts of the vendored grapheme-to-phoneme front end this site calls. */
export type Lexicon = { get(word: string): unknown; has(word: string): boolean };

export function parseLexicon(text: string): Lexicon;
export function useFullLexicon(gold: Lexicon, silver: Lexicon): void;
export function g2p(text: string): Promise<string>;
