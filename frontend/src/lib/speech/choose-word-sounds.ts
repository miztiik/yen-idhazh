/** How does each word get its sounds: from the dictionaries, spelled out, or guessed? */
import { setEspeak } from './vendor/mesm-tts/frontend/espeak_chain.mjs';
import { g2p, parseLexicon, useFullLexicon } from './vendor/mesm-tts/frontend/misaki_lite.mjs';
import type { Plx2Lex } from './vendor/mesm-tts/frontend/plx2.mjs';

type Guesser = Pick<Plx2Lex, 'raw'>;

const WORDS_AND_NUMBERS = /\p{L}+(?:'\p{L}+)*|\d+(?:[.,]\d+)*/gu;

/** What does the front end say for a word the dictionaries do not list? */
async function guess(guesser: Guesser, text: string): Promise<string> {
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

/**
 * misaki's gold and silver dictionaries are the word list the voices were trained on: an
 * unlisted word in capitals is spelled ("UK"), and only other unlisted words are guessed.
 * The compact dictionary is no word list: it keeps only the words its guesser gets wrong.
 */
export function chooseWordSounds(gold: string, silver: string, guesser: Guesser): void {
	useFullLexicon(parseLexicon(gold), parseLexicon(silver));
	// The front end asks eSpeak for unlisted words; eSpeak is GPL and not shipped.
	setEspeak(async () => ({ phonemize: (text: string) => guess(guesser, text) }));
}
