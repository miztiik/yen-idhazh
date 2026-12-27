/** How does each word get its sounds: from the dictionaries, spelled out, or guessed? */
import { setEspeak } from './vendor/mesm-tts/frontend/espeak_chain.mjs';
import { g2p, parseLexicon, useFullLexicon } from './vendor/mesm-tts/frontend/misaki_lite.mjs';
import type { Plx2Lex } from './vendor/mesm-tts/frontend/plx2.mjs';

type Guesser = Pick<Plx2Lex, 'raw'>;

const WORDS_AND_NUMBERS = /[\p{L}\p{M}]+(?:['\u2019][\p{L}\p{M}]+)*|\d+(?:[.,]\d+)*/gu;

/** A single unlisted word is guessed; a joined group ("Xiaomi-made") is read part by part. */
async function guess(guesser: Guesser, text: string): Promise<string> {
	const parts = text.match(WORDS_AND_NUMBERS) ?? [];
	if (parts.length > 1) return (await Promise.all(parts.map(g2p))).join(' ');
	return String(guesser.raw(parts[0] ?? text) ?? '');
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
