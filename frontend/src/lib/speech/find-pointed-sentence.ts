/** Which sentence of a story's text sits at a point on the screen? */
import type { StorySentence } from './read-stories-aloud';

/** The sentence of text `part` holding character `offset`, or -1 between sentences. */
export function sentenceAtOffset(sentences: readonly StorySentence[], part: number, offset: number): number {
	return sentences.findIndex((sentence) => sentence.part === part && offset >= sentence.start && offset < sentence.end);
}

/** How many characters into `element`'s text the point falls; null off the text. */
export function offsetAt(element: Element, x: number, y: number): number | null {
	const caret = document.caretPositionFromPoint?.(x, y);
	const legacy = caret ? null : document.caretRangeFromPoint?.(x, y);
	const node = caret?.offsetNode ?? legacy?.startContainer;
	if (!node || !element.contains(node)) return null;
	const before = document.createRange();
	before.selectNodeContents(element);
	before.setEnd(node, caret?.offset ?? legacy!.startOffset);
	return before.toString().length;
}
