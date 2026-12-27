/** Which words are spelled out, and which are guessed? */
import { expect, test } from '@playwright/test';
import { chooseWordSounds } from '../src/lib/speech/choose-word-sounds';
import { g2p } from '../src/lib/speech/vendor/mesm-tts/frontend/misaki_lite.mjs';
import type { Plx2Lex } from '../src/lib/speech/vendor/mesm-tts/frontend/plx2.mjs';

const LISTED: Record<string, string> = { U: 'j\u02c8u', K: 'k\u02c8A', made: 'm\u02c8Ad', vinyl: 'v\u02c8In\u1d4al' };
const GUESS = 'z\u02c8um';

// Like the real compact dictionary: it guesses any unlisted word, and claims to know it.
const DICTIONARY: Plx2Lex = {
	rawExact: (word) => LISTED[word],
	raw: (word) => LISTED[word] ?? GUESS,
	get: (word) => LISTED[word] ?? GUESS,
	has: () => true
};

test('an unlisted acronym is spelled out, an unlisted word is guessed', async () => {
	chooseWordSounds(DICTIONARY);
	expect(await g2p('UK vinyl')).toBe('j\u02ccuk\u02c8A v\u02c8In\u1d4al');
	expect(await g2p('Xiaomi')).toBe(GUESS);
	expect(await g2p('Xiaomi-made')).toBe(`${GUESS} m\u02c8Ad`);
});
