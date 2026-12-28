/** How loud is a sentence, moment by moment? */

const STEPS_PER_SECOND = 100;

/** One value per 10 ms from 0 to 1, where 1 is the sentence's 95th-percentile loudness. */
export function measureLoudness(samples: Float32Array, sampleRate: number): Float32Array {
	const step = Math.max(1, Math.round(sampleRate / STEPS_PER_SECOND));
	const levels = new Float32Array(Math.ceil(samples.length / step));
	for (let index = 0; index < levels.length; index += 1) {
		const start = index * step;
		const end = Math.min(samples.length, start + step);
		let sum = 0;
		for (let at = start; at < end; at += 1) sum += samples[at]! * samples[at]!;
		levels[index] = Math.sqrt(sum / (end - start));
	}
	const loud = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.95)] || 1;
	return levels.map((level) => Math.min(1, level / loud));
}

/** The loudness at `seconds`, 0 outside the sentence. */
export function loudnessAt(levels: Float32Array, seconds: number): number {
	return levels[Math.floor(seconds * STEPS_PER_SECOND)] ?? 0;
}

export function lengthInSeconds(levels: Float32Array): number {
	return levels.length / STEPS_PER_SECOND;
}

/** `count` bar heights from 0 to 1 across the sentence; the power lifts quiet speech so it shows. */
export function barHeights(levels: Float32Array, count: number): number[] {
	return Array.from({ length: count }, (_, bar) => {
		const from = Math.floor((bar * levels.length) / count);
		const to = Math.max(from + 1, Math.floor(((bar + 1) * levels.length) / count));
		let sum = 0;
		for (let index = from; index < to && index < levels.length; index += 1) sum += levels[index]!;
		return (sum / (to - from)) ** 0.7;
	});
}
