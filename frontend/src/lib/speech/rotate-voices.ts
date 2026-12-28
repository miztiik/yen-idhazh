/** Which voice does Mix read with, and when does it change? */

export type VoiceMix = {
	/** The voice Mix will change to next. */
	readonly next: string;
	/** Stories heard to the end in the current voice. */
	readonly heard: number;
	start(voice: string): void;
	/** Counts a story heard to the end, and returns the voice to read the next one. */
	finishStory(ready: (voice: string) => boolean): string;
};

export type MixOptions = {
	min: number;
	max: number;
	voices: () => readonly string[];
	random?: () => number;
};

export function createVoiceMix(first: string, { min, max, voices, random = Math.random }: MixOptions): VoiceMix {
	let current = first;
	let next = first;
	let heard = 0;
	let length = min;
	let unused: string[] = [];

	// Every other voice gets a turn before any repeats.
	function draw(): string {
		const others = voices().filter((voice) => voice !== current);
		unused = unused.filter((voice) => others.includes(voice));
		if (unused.length === 0) unused = others;
		return unused.splice(Math.floor(random() * unused.length), 1)[0] ?? current;
	}

	function start(voice: string): void {
		current = voice;
		heard = 0;
		length = min + Math.floor(random() * (max - min + 1));
		next = draw();
	}

	start(first);
	return {
		get next() {
			return next;
		},
		get heard() {
			return heard;
		},
		start,
		finishStory(ready) {
			heard += 1;
			if (next === current) next = draw();
			if (heard >= length && next !== current && ready(next)) start(next);
			return current;
		}
	};
}
