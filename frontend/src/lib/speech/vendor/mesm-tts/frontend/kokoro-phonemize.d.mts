/** The parts of the vendored eSpeak wrapper this site calls. */

/** eSpeak NG's own call: the sounds of each sentence of `text`. */
export type Espeak = (text: string, language: string) => Promise<string[]>;

export function useEngine(engine: Espeak): void;
export function phonemize(text: string, language: string): Promise<string>;
