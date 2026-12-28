/** How does each word get its sounds: from the dictionaries, or from the reader of words they lack? */
import type { UnlistedWordReader } from './load-unlisted-word-reader';
import { setEspeak } from './vendor/mesm-tts/frontend/espeak_chain.mjs';
import { parseLexicon, useFullLexicon } from './vendor/mesm-tts/frontend/misaki_lite.mjs';

/**
 * misaki's gold and silver dictionaries are the word list the voices were trained on: an
 * unlisted word in capitals is spelled ("UK"), and any other goes to `unlisted`.
 */
export function chooseWordSounds(gold: string, silver: string, unlisted: UnlistedWordReader): void {
	useFullLexicon(parseLexicon(gold), parseLexicon(silver));
	setEspeak(async () => unlisted);
}
