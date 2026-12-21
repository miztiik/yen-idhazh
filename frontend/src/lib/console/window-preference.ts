/** Validate the preset kept by one mounted Console. */

export interface WindowChoice {
	readonly days: number;
	select(days: number): void;
}

export function createWindowPreference(
	initial: number,
	presets: readonly number[],
	changed: (days: number) => void
): WindowChoice {
	if (!presets.includes(initial)) throw new Error('The initial window must be a configured preset.');
	let days = initial;
	function select(next: number): void {
		if (!presets.includes(next)) throw new Error('The window must be a configured preset.');
		days = next;
		changed(next);
	}
	return {
		get days() { return days; },
		select
	};
}
