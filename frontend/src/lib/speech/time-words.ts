/** When is each word of a sentence spoken? */

/** The voice reports no timings, so a word takes time in proportion to the sounds it holds. */
export type WeightedWord = { from: number; to: number; weight: number; pause: number };
export type TimedWord = { from: number; to: number; start: number; end: number };

// Stress marks and punctuation add no length of their own.
const SILENT = /[\u02c8\u02cc\s;:,.!?\u2014\u2026"\u201c\u201d()'-]/g;
const PAUSE_AFTER = /[,;:\u2014]["'\u201d\u2019)]*$/;

export async function weighWords(
	sentence: string,
	phonemize: (word: string) => Promise<string>,
	pauseWeight: number
): Promise<WeightedWord[]> {
	const words: WeightedWord[] = [];
	for (const match of sentence.matchAll(/\S+/g)) {
		const word = match[0];
		if (!/[\p{L}\p{N}]/u.test(word)) {
			const previous = words.at(-1);
			if (previous) previous.pause += pauseWeight;
			continue;
		}
		const sounds = (await phonemize(word)).replace(SILENT, '').length;
		words.push({
			from: match.index,
			to: match.index + word.length,
			weight: Math.max(1, sounds),
			pause: PAUSE_AFTER.test(word) ? pauseWeight : 0
		});
	}
	return words;
}

export function timeWords(
	words: readonly WeightedWord[],
	duration: number,
	lead: number,
	trail: number
): TimedWord[] {
	const voiced = Math.max(0, duration - lead - trail);
	const total = words.reduce((sum, word) => sum + word.weight + word.pause, 0);
	let spent = 0;
	return words.map(({ from, to, weight, pause }) => {
		const start = lead + (voiced * spent) / total;
		spent += weight + pause;
		return { from, to, start, end: lead + (voiced * (spent - pause)) / total };
	});
}

/** The last word that has started, so a pause keeps it lit instead of blinking. */
export function wordAt(words: readonly TimedWord[], seconds: number): TimedWord | null {
	let found: TimedWord | null = null;
	for (const word of words) {
		if (word.start > seconds) break;
		found = word;
	}
	return found;
}
