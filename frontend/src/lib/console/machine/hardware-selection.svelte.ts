/** Keep a Hardware chart's resting, hovered and pinned slots distinct and valid. */
import type { HardwareSlot } from './hardware-slots';

export function useHardwareSelection(slots: () => readonly HardwareSlot[], recorded: (index: number) => boolean) {
	let heldKey = $state<string | null>(null);
	let hoveredKey = $state<string | null>(null);
	let pickedKey = $state<string | null>(null);
	const indices = $derived(new Map(slots().map(({ key }, index) => [key, index])));
	const valid = (key: string | null) => {
		const index = key === null ? undefined : indices.get(key);
		return index !== undefined && recorded(index) ? index : null;
	};
	const recordedIndices = $derived(slots().flatMap((_, index) => recorded(index) ? [index] : []));
	const coordinates = $derived(new Map(recordedIndices.map((index, order) => [index, order])));
	const held = $derived(valid(heldKey));
	const inspected = $derived(valid(hoveredKey));
	const picked = $derived(valid(pickedKey) ?? recordedIndices.at(-1) ?? null);
	const active = $derived(held ?? inspected ?? picked);
	const position = $derived(picked === null && held === null ? -1 : coordinates.get(held ?? picked ?? -1) ?? -1);

	$effect(() => {
		if (heldKey !== null && held === null) heldKey = null;
		if (hoveredKey !== null && inspected === null) hoveredKey = null;
		if (pickedKey !== null && valid(pickedKey) === null) pickedKey = null;
	});

	function keyAt(index: number | null): string | null {
		return index !== null && recorded(index) ? slots()[index]?.key ?? null : null;
	}

	return {
		get held() { return held; },
		get inspected() { return inspected; },
		get picked() { return picked; },
		get active() { return active; },
		get position() { return position; },
		get count() { return recordedIndices.length; },
		get restingSlot() { return slots()[held ?? picked ?? -1] ?? null; },
		inspect(index: number | null) { hoveredKey = keyAt(index); },
		pin(index: number) {
			const key = keyAt(index);
			if (key === null) return;
			pickedKey = key;
			heldKey = heldKey === key ? null : key;
		},
		step(direction: -1 | 1) {
			const index = recordedIndices[position + direction];
			if (index === undefined) return;
			heldKey = null;
			hoveredKey = null;
			pickedKey = keyAt(index);
		},
		clear() { heldKey = null; hoveredKey = null; },
		reset() { heldKey = null; hoveredKey = null; pickedKey = null; }
	};
}

export type HardwareSelection = ReturnType<typeof useHardwareSelection>;
