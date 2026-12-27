/** The parts of the vendored grapheme-to-phoneme front end this site calls. */
import type { Plx2Lex } from './plx2.mjs';

export function useFullLexicon(gold: Plx2Lex, silver: Plx2Lex): void;
export function g2p(text: string): Promise<string>;
