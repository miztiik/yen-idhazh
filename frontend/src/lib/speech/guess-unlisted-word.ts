/** How does the compact guesser read a word the dictionaries lack? */
import { g2p } from './vendor/mesm-tts/frontend/misaki_lite.mjs';
import type { Plx2Lex } from './vendor/mesm-tts/frontend/plx2.mjs';

const WORDS_AND_NUMBERS = /\p{L}+(?:'\p{L}+)*|\d+(?:[.,]\d+)*/gu;

export async function guessUnlistedWord(guesser: Pick<Plx2Lex, 'raw'>, text: string): Promise<string> {
	// The dictionaries and the guesser know plain letters and a straight apostrophe only.
	const plain = text.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('\u2019', "'");
	if (plain !== text) return g2p(plain);
	const parts = plain.match(WORDS_AND_NUMBERS) ?? [];
	const [word = ''] = parts;
	// A joined group ("Xiaomi-made") or a number behind a symbol ("\u20b9500") is read part by part.
	if (parts.length > 1 || (word !== plain && /\d/.test(word))) {
		return (await Promise.all(parts.map(g2p))).join(' ');
	}
	const sounds = String(guesser.raw(word) ?? '');
	// Nothing to guess ("kg", "Rs"): say the letters.
	if (sounds || word.length < 2) return sounds;
	return (await Promise.all([...word.toUpperCase()].map(g2p))).join(' ');
}
