/** Which words come from the dictionaries, which are spelled out, and which are guessed? */
import { expect, test } from '@playwright/test';
import { chooseWordSounds } from '../src/lib/speech/choose-word-sounds';
import { g2p } from '../src/lib/speech/vendor/mesm-tts/frontend/misaki_lite.mjs';

// The publisher's packed format: a shared-prefix digit, the rest of the word, a tab, the sounds.
const pack = (entries: Record<string, string>) =>
	Object.keys(entries).sort().map((word) => `0${word}\t${entries[word]}`).join('\n');
const GOLD = pack({
	G: '\u02a4\u02c8i', K: 'k\u02c8A', Perez: 'p\u02c8\u025b\u0279\u025bz', U: 'j\u02c8u',
	five: 'f\u02c8Iv', made: 'm\u02c8Ad', vinyl: 'v\u02c8In\u1d4al'
});
const SILVER = pack({ zebra: 'z\u02c8ib\u0279\u0259' });
const GUESS = 'z\u02c8um';
// Like the compact dictionary's guesser: something for a word with a vowel, nothing without one.
const GUESSER = { raw: (word: string) => (/[aeiou]/i.test(word) ? GUESS : '') };

test('an acronym no dictionary lists is spelled out, and any other unlisted word is guessed', async () => {
	chooseWordSounds(GOLD, SILVER, GUESSER);
	expect(await g2p('UK vinyl')).toBe('j\u02ccuk\u02c8A v\u02c8In\u1d4al');
	expect(await g2p('Xiaomi-made')).toBe(`${GUESS} m\u02c8Ad`);
});

test('accents, stray symbols and words nothing can guess are still said', async () => {
	chooseWordSounds(GOLD, SILVER, GUESSER);
	expect(await g2p('P\u00e9rez')).toBe('p\u02c8\u025b\u0279\u025bz');
	expect(await g2p('\u20b95')).toBe('f\u02c8Iv');
	expect(await g2p('kg')).toBe('k\u02c8A \u02a4\u02c8i');
});
