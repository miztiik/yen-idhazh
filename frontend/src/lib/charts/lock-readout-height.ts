/** SteadySlot height-lock helper: preserve a readout strip's high-water block size per container width. */

export interface ReadoutHeightLock {
	readonly width: number;
	readonly height: number;
}

const WIDTH_TOLERANCE_PX = 2;

/** Compute the next high-water height lock, resetting when container width meaningfully changes. */
export function nextLockedHeight(
	previous: ReadoutHeightLock | null,
	width: number,
	height: number
): ReadoutHeightLock {
	const nextWidth = Math.max(0, Math.round(width));
	const nextHeight = Math.max(0, Math.ceil(height));
	if (previous === null || Math.abs(nextWidth - previous.width) > WIDTH_TOLERANCE_PX) {
		return { width: nextWidth, height: nextHeight };
	}
	return { width: previous.width, height: Math.max(previous.height, nextHeight) };
}

/** Svelte action that preserves the tallest observed readout height at the current container width. */
export function lockReadoutHeight(node: HTMLElement): { destroy: () => void } {
	if (typeof ResizeObserver === 'undefined') return { destroy: () => undefined };
	let lock: ReadoutHeightLock | null = null;
	let applying = false;

	const measure = () => {
		if (applying) return;
		applying = true;
		try {
			const rect = node.getBoundingClientRect();
			if (rect.width <= 0) return;
			const widthChanged =
				lock === null || Math.abs(Math.round(rect.width) - lock.width) > WIDTH_TOLERANCE_PX;
			let height = rect.height;
			if (widthChanged) {
				node.style.minBlockSize = '';
				height = node.getBoundingClientRect().height;
			}
			lock = nextLockedHeight(lock, rect.width, height);
			if (lock.height > 0) node.style.minBlockSize = `${lock.height}px`;
		} finally {
			applying = false;
		}
	};

	const observer = new ResizeObserver(measure);
	observer.observe(node);
	measure();
	return {
		destroy() {
			observer.disconnect();
			node.style.minBlockSize = '';
		}
	};
}
