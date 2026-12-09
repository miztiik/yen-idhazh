/** Share reactive hover and click-to-pin UTC selection across sibling charts in a panel group. */

export type SelectionStep = 'prev' | 'next' | 'first' | 'last';

export interface DaySelectionOptions<T> {
	/** Equality predicate for toggling a repeated pin off and locating stepped items. */
	readonly same?: (left: T, right: T) => boolean;
}

export interface DaySelection<T> {
	readonly hovered: T | null;
	readonly pinned: T | null;
	readonly active: T | null;
	readonly isPinned: boolean;
	hover(next: T | null): void;
	pin(next: T): void;
	clear(): void;
	step(items: readonly T[], direction: SelectionStep, fallback?: T | null): T | null;
}

export function createDaySelection<T = string>(
	options: DaySelectionOptions<T> = {}
): DaySelection<T> {
	const same = options.same ?? Object.is;
	let hovered = $state.raw<T | null>(null);
	let pinned = $state.raw<T | null>(null);

	return {
		get hovered() {
			return hovered;
		},
		get pinned() {
			return pinned;
		},
		get active() {
			return hovered ?? pinned;
		},
		get isPinned() {
			return hovered === null && pinned !== null;
		},
		hover(next: T | null) {
			hovered = next;
		},
		pin(next: T) {
			pinned = pinned !== null && same(pinned, next) ? null : next;
			hovered = null;
		},
		clear() {
			hovered = null;
			pinned = null;
		},
		step(items: readonly T[], direction: SelectionStep, fallback: T | null = null): T | null {
			if (items.length === 0) return null;
			const anchor = pinned ?? hovered ?? fallback;
			const index = anchor === null ? -1 : items.findIndex((item) => same(item, anchor));
			const current = index < 0 ? items.length - 1 : index;
			const nextIndex = direction === 'first' ? 0
				: direction === 'last' ? items.length - 1
				: direction === 'prev' ? Math.max(0, current - 1)
				: Math.min(items.length - 1, current + 1);
			const target = items[nextIndex]!;
			pinned = target;
			hovered = null;
			return target;
		}
	};
}
