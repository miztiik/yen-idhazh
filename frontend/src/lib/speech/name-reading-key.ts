/** Which reader control does a key press mean? */

export type ReadingKey =
	| 'toggle'
	| 'previous-sentence'
	| 'next-sentence'
	| 'previous-story'
	| 'next-story'
	| 'slower'
	| 'faster'
	| 'close';

const KEYS: Record<string, ReadingKey> = {
	' ': 'toggle',
	k: 'toggle',
	ArrowLeft: 'previous-sentence',
	ArrowRight: 'next-sentence',
	p: 'previous-story',
	n: 'next-story',
	'-': 'slower',
	'=': 'faster',
	'+': 'faster',
	Escape: 'close'
};

// Typing, choosing inside a menu, and pressing a focused control keep their own meaning.
const TYPING = 'input, textarea, select, [contenteditable], [role="combobox"], [popover]';
const PRESSABLE = 'button, a, summary, [role="switch"], [role="button"]';

export function readingKey(event: KeyboardEvent): ReadingKey | null {
	if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.defaultPrevented) return null;
	const target = event.target as { closest?(selector: string): unknown } | null;
	if (target?.closest?.(TYPING)) return null;
	if (event.key === ' ' && target?.closest?.(PRESSABLE)) return null;
	return KEYS[event.key.length === 1 ? event.key.toLowerCase() : event.key] ?? null;
}
