/** When should the page scroll to what is being read, and when has the reader taken over? */

export type FollowBand = { top: number; bottom: number; aim: number };

/** How far to scroll so a line at `lineTop` returns to the band of the `space` above the player; null to stay. */
export function scrollFor(lineTop: number, space: number, band: FollowBand): number | null {
	if (lineTop >= band.top * space && lineTop <= band.bottom * space) return null;
	return lineTop - band.aim * space;
}

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);

/** Calls `taken` when the reader scrolls by hand; the player's own scrolling never counts. */
export function watchReaderScrolling(taken: () => void, ignore: string): () => void {
	const outside = (event: Event) => !(event.target as Element | null)?.closest?.(ignore);
	const onPointer = (event: Event) => outside(event) && taken();
	const onKey = (event: KeyboardEvent) => SCROLL_KEYS.has(event.key) && !event.defaultPrevented && outside(event) && taken();
	const onScrollbar = (event: PointerEvent) => event.clientX >= document.documentElement.clientWidth && taken();
	window.addEventListener('wheel', onPointer, { passive: true });
	window.addEventListener('touchmove', onPointer, { passive: true });
	window.addEventListener('keydown', onKey);
	window.addEventListener('pointerdown', onScrollbar);
	return () => {
		window.removeEventListener('wheel', onPointer);
		window.removeEventListener('touchmove', onPointer);
		window.removeEventListener('keydown', onKey);
		window.removeEventListener('pointerdown', onScrollbar);
	};
}
