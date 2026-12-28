/** Which words on the page are marked as being read? */

/** A range over characters [start, end) of an element's text, across its text nodes. */
export function rangeIn(element: Element, start: number, end: number): Range | null {
	const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	const range = document.createRange();
	let offset = 0;
	let started = false;
	for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
		const next = offset + node.length;
		if (!started && start < next) {
			range.setStart(node, start - offset);
			started = true;
		}
		if (started && end <= next) {
			range.setEnd(node, end - offset);
			return range;
		}
		offset = next;
	}
	return null;
}

export type Mark = 'listen-sentence' | 'listen-word' | 'listen-hover';

/** Marks text without changing the page's markup; a browser without highlights reads on unmarked. */
export function mark(name: Mark, range: Range | null): void {
	if (!('highlights' in CSS)) return;
	if (!range) {
		CSS.highlights.delete(name);
		return;
	}
	const highlight = new Highlight(range);
	// The word's box sits on top of its sentence's.
	if (name === 'listen-word') highlight.priority = 1;
	CSS.highlights.set(name, highlight);
}
