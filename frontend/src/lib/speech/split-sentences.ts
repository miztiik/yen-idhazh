/** Where does each sentence of a text start and end? */
export type Sentence = { start: number; end: number; text: string };

// A full stop after one of these does not end a sentence; the segmenter breaks after most of them.
const ABBREVIATION =
	/(?:^|[\s"'(\u201c])(?:Mr|Mrs|Ms|Dr|Prof|Sen|Rep|Gov|Gen|Lt|Col|Sgt|Capt|Adm|Rev|St|Mt|Ft|Jr|Sr|vs|etc|Inc|Ltd|Co|Corp|Bros|No|e\.g|i\.e|[A-Z]|(?:[A-Z]\.)+[A-Z])\.$/;

export function splitSentences(text: string): Sentence[] {
	const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
	const spans: { start: number; end: number }[] = [];
	let from: number | null = null;
	for (const { index, segment } of segmenter.segment(text)) {
		const end = index + segment.length;
		const last = spans.at(-1);
		// A quoted question runs on into the sentence that holds it: "Why?" she asked.
		if (from === null && last && /^\p{Ll}/u.test(segment)) {
			last.end = end;
			continue;
		}
		from ??= index;
		if (ABBREVIATION.test(text.slice(from, end).trimEnd())) continue;
		spans.push({ start: from, end });
		from = null;
	}
	if (from !== null) spans.push({ start: from, end: text.length });
	return spans.flatMap((span) => {
		const raw = text.slice(span.start, span.end);
		const start = span.start + raw.length - raw.trimStart().length;
		const sentence = raw.trim();
		return /[\p{L}\p{N}]/u.test(sentence) ? [{ start, end: start + sentence.length, text: sentence }] : [];
	});
}
