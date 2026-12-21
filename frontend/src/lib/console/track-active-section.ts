/** Resolve the active on-page section id from viewport positions and click-lock state. */

export interface SectionAnchorPosition {
	readonly id: string;
	readonly top: number;
}

export interface ActiveSectionInput {
	readonly sections: readonly SectionAnchorPosition[];
	readonly thresholdPx: number;
	readonly viewportHeight: number;
	readonly scrollY: number;
	readonly documentHeight: number;
	readonly lockedId?: string | null;
	readonly bottomSlopPx?: number;
	readonly bottomVisibilityShare?: number;
}

/** Pick the active grouped section without jumping to the last section on short pages. */
export function computeActiveSection(input: ActiveSectionInput): string | null {
	const {
		sections,
		thresholdPx,
		viewportHeight,
		scrollY,
		documentHeight,
		lockedId = null,
		bottomSlopPx = 8,
		bottomVisibilityShare = 0.45
	} = input;
	if (sections.length === 0) return null;
	if (lockedId !== null && sections.some((section) => section.id === lockedId)) return lockedId;

	let current = sections[0].id;
	for (const section of sections) {
		if (section.top <= thresholdPx) current = section.id;
	}

	const last = sections[sections.length - 1];
	const nearBottom = scrollY > 0 && viewportHeight + scrollY >= documentHeight - bottomSlopPx;
	if (nearBottom && last.top < viewportHeight * bottomVisibilityShare) {
		current = last.id;
	}
	return current;
}
