/** The parts of the vendored unknown-word fallback this site calls. */
export function setEspeak(
	load: () => Promise<{ phonemize(text: string, language: string): Promise<string> }>
): void;
