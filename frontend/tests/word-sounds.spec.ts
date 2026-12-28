/** Which words come from the dictionaries, and who reads the words they lack? */
import { expect, test } from '@playwright/test';
import { chooseWordSounds } from '../src/lib/speech/choose-word-sounds';
import { loadUnlistedWordReader } from '../src/lib/speech/load-unlisted-word-reader';
import { g2p } from '../src/lib/speech/vendor/mesm-tts/frontend/misaki_lite.mjs';

// The publisher's packed format: a shared-prefix digit, the rest of the word, a tab, the sounds.
const pack = (entries: Record<string, string>) =>
	Object.keys(entries).sort().map((word) => `0${word}\t${entries[word]}`).join('\n');
const GOLD = pack({
	G: '\u02a4\u02c8i', K: 'k\u02c8A', Perez: 'p\u02c8\u025b\u0279\u025bz', U: 'j\u02c8u', five: 'f\u02c8Iv',
	vinyl: 'v\u02c8In\u1d4al'
});
const SILVER = pack({ zebra: 'z\u02c8ib\u0279\u0259' });
// Stand-ins for eSpeak NG: the address answers, or it fails to load.
const address = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const ESPEAK = address("export const phonemize = async () => ['z\\u02c8um'];");
const BLOCKED = address("throw new Error('blocked');");
// Like the compact guesser: something for a word with a vowel, nothing without one.
const loadGuesser = async () => ({ raw: (word: string) => (/[aeiou]/i.test(word) ? 'w\u02c8um' : '') });

test('an acronym no dictionary lists is spelled out, and any other unlisted word goes to eSpeak', async () => {
	chooseWordSounds(GOLD, SILVER, await loadUnlistedWordReader(ESPEAK, loadGuesser));
	expect(await g2p('UK vinyl')).toBe('j\u02ccuk\u02c8A v\u02c8In\u1d4al');
	expect(await g2p('Xiaomi')).toBe('z\u02c8um');
});

test('when eSpeak cannot load, the compact guesser reads unlisted words and none go silent', async () => {
	chooseWordSounds(GOLD, SILVER, await loadUnlistedWordReader(BLOCKED, loadGuesser));
	expect(await g2p('Xiaomi')).toBe('w\u02c8um');
	expect(await g2p('P\u00e9rez')).toBe('p\u02c8\u025b\u0279\u025bz');
	expect(await g2p('\u20b95')).toBe('f\u02c8Iv');
	expect(await g2p('kg')).toBe('k\u02c8A \u02a4\u02c8i');
});
