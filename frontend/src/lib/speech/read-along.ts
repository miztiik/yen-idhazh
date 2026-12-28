/** How does the page keep up with the voice? */
import { offsetAt, sentenceAtOffset } from './find-pointed-sentence';
import { scrollFor, watchReaderScrolling, type FollowBand } from './follow-reading';
import { mark, rangeIn } from './mark-reading';
import type { ReadingState, StoryReader, StorySentence } from './read-stories-aloud';

export type PageText = {
	/** The element showing text `part` of story `story`, when the page has drawn it. */
	textFor(story: number, part: number): HTMLElement | null;
	/** Which story and text part an element on the page shows, if any. */
	whereIs(element: Element): { story: number; part: number } | null;
	/** Draws the story if the page is able to and has not yet. */
	reveal?(story: number): Promise<void>;
};

export type ReadAlong = ReturnType<typeof readAlong>;

export function readAlong(reader: StoryReader, page: PageText, band: FollowBand) {
	const listeners = new Set<(away: boolean) => void>();
	let state: ReadingState | null = null;
	let away = false;
	let marked = '';

	function setAway(next: boolean): void {
		if (next === away) return;
		away = next;
		for (const listener of listeners) listener(away);
	}

	function rangeFor(story: number, sentence: StorySentence, from = 0, to = sentence.text.length): Range | null {
		const element = page.textFor(story, sentence.part);
		return element ? rangeIn(element, sentence.start + from, sentence.start + to) : null;
	}

	function follow(range: Range): void {
		const line = range.getClientRects()[0];
		if (!line) return;
		const root = document.documentElement;
		const dock = parseFloat(getComputedStyle(root).getPropertyValue('--listen-dock-top')) || 0;
		const by = scrollFor(line.top, window.innerHeight - dock, band);
		const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (by !== null) window.scrollBy({ top: by, behavior: still ? 'auto' : 'smooth' });
	}

	function markSentence(story: number, sentence: StorySentence | undefined): Range | null {
		const range = sentence ? rangeFor(story, sentence) : null;
		mark('listen-sentence', range);
		if (range && !away) follow(range);
		return range;
	}

	function show(next: ReadingState): void {
		state = next;
		const speaking = next.story !== null && ['loading', 'playing', 'paused'].includes(next.status);
		const sentence = speaking ? next.sentences[next.sentence] : undefined;
		const key = sentence ? `${next.story}:${next.sentence}` : '';
		if (key !== marked) {
			marked = key;
			// A story the pager has not reached is drawn, then marked.
			if (!markSentence(next.story!, sentence) && sentence && page.reveal) {
				void page.reveal(next.story!).then(() => {
					if (marked === key) markSentence(next.story!, sentence);
				});
			}
		}
		mark('listen-word', sentence && next.word ? rangeFor(next.story!, sentence, next.word.from, next.word.to) : null);
		if (next.story === null) {
			mark('listen-hover', null);
			setAway(false);
		}
	}

	// Pointing works only while the player is open, so selecting text on a quiet page never starts sound.
	function pointedAt(event: MouseEvent): { story: number; sentence: number; range: Range | null } | null {
		const target = event.target as Element | null;
		if (!state || state.story === null || !target || target.closest('a, button')) return null;
		const where = page.whereIs(target);
		const element = where && page.textFor(where.story, where.part);
		if (!where || !element) return null;
		const offset = offsetAt(element, event.clientX, event.clientY);
		if (offset === null) return null;
		const sentences = reader.sentences(where.story);
		const sentence = sentenceAtOffset(sentences, where.part, offset);
		if (sentence < 0) return null;
		return { story: where.story, sentence, range: rangeFor(where.story, sentences[sentence]!) };
	}

	const onClick = (event: MouseEvent) => {
		if (event.defaultPrevented || window.getSelection()?.toString()) return;
		const found = pointedAt(event);
		if (!found) return;
		setAway(false);
		reader.play(found.story, found.sentence);
	};
	const onMove = (event: PointerEvent) => {
		if (event.pointerType === 'mouse') mark('listen-hover', pointedAt(event)?.range ?? null);
	};

	document.addEventListener('click', onClick);
	document.addEventListener('pointermove', onMove, { passive: true });
	const stopWatching = watchReaderScrolling(() => {
		if (state && state.story !== null) setAway(true);
	}, '[data-listen-dock], [popover]');
	const unsubscribe = reader.subscribe(show);

	return {
		subscribe(listener: (away: boolean) => void): () => void {
			listeners.add(listener);
			listener(away);
			return () => void listeners.delete(listener);
		},
		/** Follows the voice again, starting with the sentence being read. */
		back(): void {
			setAway(false);
			marked = '';
			if (state) show(state);
		},
		destroy(): void {
			document.removeEventListener('click', onClick);
			document.removeEventListener('pointermove', onMove);
			stopWatching();
			unsubscribe();
			for (const name of ['listen-sentence', 'listen-word', 'listen-hover'] as const) mark(name, null);
			listeners.clear();
		}
	};
}
