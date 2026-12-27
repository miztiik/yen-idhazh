/** How does each word get its sounds: listed in the dictionary, spelled out, or guessed? */
import { setEspeak } from './vendor/mesm-tts/frontend/espeak_chain.mjs';
import { g2p, useFullLexicon } from './vendor/mesm-tts/frontend/misaki_lite.mjs';
import type { Plx2Lex } from './vendor/mesm-tts/frontend/plx2.mjs';

const NO_SECOND_LIST = { get: () => undefined, has: () => false };
const WORDS_AND_NUMBERS = /[\p{L}\p{M}]+(?:['\u2019][\p{L}\p{M}]+)*|\d+/gu;

/** misaki's rule: a Capitalised word is also listed in lower case, and the reverse. */
function otherCase(word: string): string | null {
	if (word.length < 2) return null;
	const lower = word.toLowerCase();
	const capitalised = lower.charAt(0).toUpperCase() + lower.slice(1);
	if (word === capitalised) return lower;
	return word === lower ? capitalised : null;
}

/**
 * The compact dictionary also guesses, and claims it knows every word with a vowel, so "UK" was
 * read as the word "uk". Only listed words count as known; an unlisted acronym is then spelled.
 */
function listedWords(dictionary: Plx2Lex) {
	const find = (word: string) => {
		const other = otherCase(word);
		return dictionary.rawExact(word) ?? (other === null ? undefined : dictionary.rawExact(other));
	};
	return { get: find, has: (word: string) => find(word) !== undefined };
}

/** A single unlisted word is guessed; a joined group ("Xiaomi-made") is read part by part. */
async function guess(dictionary: Plx2Lex, text: string): Promise<string> {
	const parts = text.match(WORDS_AND_NUMBERS) ?? [];
	if (parts.length > 1) return (await Promise.all(parts.map(g2p))).join(' ');
	return String(dictionary.raw(parts[0] ?? text) ?? '');
}

export function chooseWordSounds(dictionary: Plx2Lex): void {
	useFullLexicon(listedWords(dictionary), NO_SECOND_LIST);
	// The front end asks eSpeak for unlisted words, which is GPL and not shipped.
	setEspeak(async () => ({ phonemize: (text: string) => guess(dictionary, text) }));
}
