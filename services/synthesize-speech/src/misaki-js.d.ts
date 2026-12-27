/** Which parts of misaki-js, which ships no types, does this service call? */
declare module "misaki-js" {
  export const DATA_DIR: string;
  export function normalize(text: string): string;
  export function createTokenizer(rules: unknown): (text: string) => { text: string; whitespace: string }[];
  export function createTagger(model: unknown): (words: string[]) => string[];
  export function createBart(manifest: unknown, weights: Float32Array): (word: string) => string;
  export class Lexicon {
    constructor(data: { gold: unknown; silver: unknown; british: boolean });
  }
  export function createG2P(options: { lexicon: Lexicon; fallback?: (word: string) => string }): (
    tokens: { text: string; tag: string; whitespace: string }[],
  ) => { tokens: { text: string; tag: string | null; whitespace: string; phonemes: string | null }[] };
}
