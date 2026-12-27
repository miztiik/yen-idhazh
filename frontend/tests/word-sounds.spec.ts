/** Which words come from the dictionaries, which are spelled out, and which are guessed? */
import { expect, test } from '@playwright/test';
import { chooseWordSounds } from '../src/lib/speech/choose-word-sounds';
import { g2p } from '../src/lib/speech/vendor/mesm-tts/frontend/misaki_lite.mjs';

// The publisher's packed format: a shared-prefix digit, the rest of the word, a tab, the sounds.
const pack = (entries: Record<string, string>) =>
	Object.keys(entries).sort().map((word) => `0${word}\t${entries[word]}`).join('\n');
const GOLD = pack({ K: 'k\u02c8A', U: 'j\u02c8u', made: 'm\u02c8Ad', vinyl: 'v\u02c8In\u1d4al' });
const SILVER = pack({ zebra: 'z\u02c8ib\u0279\u0259' });
const GUESS = 'z\u02c8um';
// The compact dictionary's guesser, which makes something up for any word.
const GUESSER = { raw: () => GUESS };

test('an acronym no dictionary lists is spelled out, and any other unlisted word is guessed', async () => {
	chooseWordSounds(GOLD, SILVER, GUESSER);
	expect(await g2p('UK vinyl')).toBe('j\u02ccuk\u02c8A v\u02c8In\u1d4al');
	expect(await g2p('Xiaomi-made')).toBe(`${GUESS} m\u02c8Ad`);
});
