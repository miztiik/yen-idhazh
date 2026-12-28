/** How does each word get its sounds: from the dictionaries, or from eSpeak for words they lack? */
import { setEspeak } from './vendor/mesm-tts/frontend/espeak_chain.mjs';
import { phonemize, useEngine, type Espeak } from './vendor/mesm-tts/frontend/kokoro-phonemize.mjs';
import { parseLexicon, useFullLexicon } from './vendor/mesm-tts/frontend/misaki_lite.mjs';

/**
 * misaki's gold and silver dictionaries are the word list the voices were trained on: an
 * unlisted word in capitals is spelled ("UK"), and any other unlisted word goes to eSpeak NG,
 * as on the voice publisher's page.
 */
export function chooseWordSounds(gold: string, silver: string, espeak: Espeak): void {
	useEngine(espeak);
	useFullLexicon(parseLexicon(gold), parseLexicon(silver));
	setEspeak(async () => ({ phonemize }));
}
