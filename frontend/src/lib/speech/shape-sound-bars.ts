/** How tall are the five bars of a sound meter, for the loudness heard just before each one? */

// Heights in px at the default text size.
const CREST = 10.5;
const EDGE = 4.4;
/** The share of its full height a bar keeps in silence. */
const FLOOR = 0.45;
const MIDDLE_OF_CREST = 0.45;
const EDGE_OF_MIDDLE = 0.75;
/** Seconds behind the voice each bar listens, so the shape ripples. */
const BEHIND = { left: 0.05, right: 0.09, edge: 0.12 };

/** Edge, crest, middle, crest, edge: the middle stays below both crests and the edges stay lowest. */
export function shapeSoundBars(loudness: (secondsAgo: number) => number): number[] {
	const rise = (full: number, ago: number) => full * (FLOOR + (1 - FLOOR) * loudness(ago));
	const left = rise(CREST, BEHIND.left);
	const right = rise(CREST, BEHIND.right);
	const middle = MIDDLE_OF_CREST * Math.min(left, right);
	const edge = Math.min(rise(EDGE, BEHIND.edge), EDGE_OF_MIDDLE * middle);
	return [edge, left, middle, right, edge];
}
