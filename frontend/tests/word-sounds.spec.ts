/** Which words come from the dictionaries, which are spelled out, and which are guessed? */
import { expect, test } from '@playwright/test';
import { chooseWordSounds } from '../src/lib/speech/choose-word-sounds';
import { g2p } from '../src/lib/speech/vendor/mesm-tts/frontend/misaki_lite.mjs';

// The publisher's packed format: a shared-prefix digit, the rest of the word, a tab, the sounds.
const pack = (entries: Record<string, string>) =>
	Object.keys(entries).sort().map((word) => `0${word}\t${entries[word]}`).join('\n');
const GOLD = pack({ K: 'k\u02c8A', U: 'j\u02c8u', vinyl: 'v\u02c8In\u1d4al' });
const SILVER = pack({ zebra: 'z\u02c8ib\u0279\u0259' });
const SOUNDS = 'z\u02c8um';
// Stands in for eSpeak NG, which answers a list of sounds for any word.
const ESPEAK = async () => [SOUNDS];

test('an acronym no dictionary lists is spelled out, and any other unlisted word goes to eSpeak', async () => {
	chooseWordSounds(GOLD, SILVER, ESPEAK);
	expect(await g2p('UK vinyl')).toBe('j\u02ccuk\u02c8A v\u02c8In\u1d4al');
	expect(await g2p('Xiaomi')).toBe(SOUNDS);
});
