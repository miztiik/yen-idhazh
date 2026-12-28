/** Which playable clip does each sentence have, and when is it freed? */
import type { SentenceAudio } from './declare-voice-engine';
import { encodeWav, silentEdges } from './encode-sentence-audio';
import { measureLoudness } from './measure-loudness';
import { timeWords, type TimedWord } from './time-words';

export type Clip = { url: string; words: TimedWord[]; loudness: Float32Array };

export function createClipStore(sampleRate: number) {
	const clips = new Map<string, Promise<Clip>>();

	return {
		get(key: string, synthesize: () => Promise<SentenceAudio>): Promise<Clip> {
			let made = clips.get(key);
			if (!made) {
				made = synthesize().then(({ samples, words }) => {
					const { lead, trail } = silentEdges(samples, sampleRate);
					return {
						url: URL.createObjectURL(encodeWav(samples, sampleRate)),
						words: timeWords(words, samples.length / sampleRate, lead, trail),
						loudness: measureLoudness(samples, sampleRate)
					};
				});
				made.catch(() => {
					if (clips.get(key) === made) clips.delete(key);
				});
				clips.set(key, made);
			}
			return made;
		},
		/** Frees every clip whose key does not start with `prefix`. */
		keepOnly(prefix: string | null): void {
			for (const [key, made] of clips) {
				if (prefix !== null && key.startsWith(prefix)) continue;
				clips.delete(key);
				void made.then((clip) => URL.revokeObjectURL(clip.url), () => {});
			}
		}
	};
}
