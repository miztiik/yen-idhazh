/** Keep a Hardware chart's resting, hovered and pinned slots distinct and valid. */
import { slotLabel, type HardwareSlot } from './hardware-slots';

export function useHardwareSelection(slots: () => readonly HardwareSlot[], recorded: (index: number) => boolean) {
	let heldKey = $state<string | null>(null);
	let hoveredKey = $state<string | null>(null);
	const indices = $derived(new Map(slots().map(({ key }, index) => [key, index])));
	const valid = (key: string | null) => {
		const index = key === null ? undefined : indices.get(key);
		return index !== undefined && recorded(index) ? index : null;
	};
	const recordedIndices = $derived(slots().flatMap((_, index) => recorded(index) ? [index] : []));
	const held = $derived(valid(heldKey));
	const inspected = $derived(valid(hoveredKey));
	const picked = $derived(held ?? recordedIndices.at(-1) ?? null);
	const active = $derived(held ?? inspected ?? picked);

	$effect(() => {
		if (heldKey !== null && held === null) heldKey = null;
		if (hoveredKey !== null && inspected === null) hoveredKey = null;
	});

	function keyAt(index: number | null): string | null {
		return index !== null && recorded(index) ? slots()[index]?.key ?? null : null;
	}

	return {
		get held() { return held; },
		get heldDay() { return held === null ? null : slots()[held]?.date ?? null; },
		get heldLabel() { return held === null ? null : slotLabel(slots(), held); },
		get inspected() { return inspected; },
		get picked() { return picked; },
		get active() { return active; },
		get restingSlot() { return slots()[picked ?? -1] ?? null; },
		inspect(index: number | null) { hoveredKey = keyAt(index); },
		pin(index: number) {
			const key = keyAt(index);
			if (key !== null) heldKey = heldKey === key ? null : key;
		},
		clear() { heldKey = null; hoveredKey = null; }
	};
}

export type HardwareSelection = ReturnType<typeof useHardwareSelection>;
