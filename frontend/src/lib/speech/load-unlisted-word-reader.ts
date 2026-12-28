/** Who reads the words the dictionaries lack: eSpeak NG, or the compact guesser if it cannot load? */
import { guessUnlistedWord } from './guess-unlisted-word';
import { phonemize, useEngine, type Espeak } from './vendor/mesm-tts/frontend/kokoro-phonemize.mjs';
import type { Plx2Lex } from './vendor/mesm-tts/frontend/plx2.mjs';

export type UnlistedWordReader = { phonemize(text: string, language: string): Promise<string> };

export async function loadUnlistedWordReader(
	espeakUrl: string,
	loadGuesser: () => Promise<Pick<Plx2Lex, 'raw'>>
): Promise<UnlistedWordReader> {
	try {
		// eSpeak NG unpacks itself with this, and never answers without it.
		if (typeof DecompressionStream !== 'function') throw new Error('This browser cannot unpack eSpeak NG.');
		const espeak = (await import(/* @vite-ignore */ espeakUrl)) as { phonemize: Espeak };
		await espeak.phonemize('hello', 'en-us');
		useEngine(espeak.phonemize);
		return { phonemize };
	} catch (error) {
		console.warn('eSpeak NG did not load, so words the dictionaries lack are guessed.', error);
		const guesser = await loadGuesser();
		return { phonemize: (text) => guessUnlistedWord(guesser, text) };
	}
}
