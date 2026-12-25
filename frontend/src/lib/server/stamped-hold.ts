/** Keep derived answers while the disk state they came from is unchanged, so a repeat visit costs a check and not a rebuild. */

/** One answer per key. A stamp names the state the answer was derived from; a different stamp is a miss. */
export function stampedHold<T>() {
	const held = new Map<string, { stamp: string; value: T }>();
	return {
		peek(key: string, stamp: string): T | undefined {
			const found = held.get(key);
			return found?.stamp === stamp ? found.value : undefined;
		},
		set(key: string, stamp: string, value: T): void {
			held.set(key, { stamp, value });
		},
		/** Forget every key not named, so the hold stays the size of what is asked for. */
		keep(keys: ReadonlySet<string>): void {
			for (const key of held.keys()) if (!keys.has(key)) held.delete(key);
		}
	};
}
