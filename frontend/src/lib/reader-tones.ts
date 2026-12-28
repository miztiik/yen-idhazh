/** Map a story's classifiers, desks, lenses, and sources to config-generated CSS tone tokens. */
import taxonomy from '../../../config/taxonomy.json' with { type: 'json' };
import type { ClassifierPill } from './payload/classifiers';

export interface ReaderPaletteCounts {
	stancePairs: number;
	labelTones: number;
	sourceSwatches: number;
}

export interface PillToneVars {
	bg: string;
	text: string;
	border: string;
}

export interface LabelToneVars {
	bg: string;
	text: string;
}

const DEFAULT_COUNTS: ReaderPaletteCounts = {
	stancePairs: 5,
	labelTones: 8,
	sourceSwatches: 12
};

const KNOWN_SENTIMENTS = new Set(['positive', 'negative', 'neutral']);

const VERTICAL_INDEX: Readonly<Record<string, number>> = Object.fromEntries(
	taxonomy.sections.map((entry, index) => [entry.id, index])
);

const LENS_INDEX: Readonly<Record<string, number>> = Object.fromEntries(
	taxonomy.tags.filter((entry) => entry.status !== 'retired').map((entry, index) => [entry.id, index])
);

const STANCE_AXIS_INDEX: Readonly<Record<string, number>> = Object.fromEntries(
	taxonomy.stance_axes.map((axis, index) => [axis.id, index])
);

const STANCE_POLE_SIDE: Readonly<Record<string, Readonly<Record<string, 'a' | 'b'>>>> =
	Object.fromEntries(
		taxonomy.stance_axes.map((axis) => [
			axis.id,
			Object.fromEntries(axis.poles.map((pole, index) => [pole.id, index === 0 ? 'a' : 'b']))
		])
	);

function activeCounts(override?: Partial<ReaderPaletteCounts>): ReaderPaletteCounts {
	const base =
		typeof __READER_PALETTE_COUNTS__ !== 'undefined' ? __READER_PALETTE_COUNTS__ : DEFAULT_COUNTS;
	return {
		stancePairs: override?.stancePairs ?? base.stancePairs,
		labelTones: override?.labelTones ?? base.labelTones,
		sourceSwatches: override?.sourceSwatches ?? base.sourceSwatches
	};
}

/** Deterministic non-negative slot index for any identifier. */
export function stableSlot(id: string, count: number): number {
	let hash = 2166136261;
	for (let i = 0; i < id.length; i += 1) {
		hash ^= id.charCodeAt(i);
		hash = Math.imul(hash, 16777619) >>> 0;
	}
	return hash % Math.max(1, count);
}

/** CSS custom properties for one sentiment or stance classification pill. */
export function classifierTone(
	pill: Pick<ClassifierPill, 'group' | 'id' | 'axis'>,
	counts?: Partial<ReaderPaletteCounts>
): PillToneVars {
	if (pill.group === 'sentiment') {
		const role = KNOWN_SENTIMENTS.has(pill.id) ? pill.id : 'neutral';
		return {
			bg: `var(--pill-sentiment-${role}-bg)`,
			text: `var(--pill-sentiment-${role}-text)`,
			border: `var(--pill-sentiment-${role}-border)`
		};
	}

	const { stancePairs } = activeCounts(counts);
	const axisId = pill.axis ?? pill.id;
	const pairIndex =
		axisId in STANCE_AXIS_INDEX
			? STANCE_AXIS_INDEX[axisId]! % stancePairs
			: stableSlot(axisId, stancePairs);
	const side: 'a' | 'b' =
		STANCE_POLE_SIDE[axisId]?.[pill.id] ?? (stableSlot(pill.id, 2) === 0 ? 'a' : 'b');

	return {
		bg: `var(--pill-stance-${pairIndex}-${side}-bg)`,
		text: `var(--pill-stance-${pairIndex}-${side}-text)`,
		border: `var(--pill-stance-${pairIndex}-${side}-border)`
	};
}

/** CSS custom properties for one desk tag; active desks use non-colliding taxonomy slots. */
export function deskTone(deskId: string, counts?: Partial<ReaderPaletteCounts>): LabelToneVars {
	const { labelTones } = activeCounts(counts);
	const slot =
		deskId in VERTICAL_INDEX
			? VERTICAL_INDEX[deskId]! % labelTones
			: stableSlot(`desk:${deskId}`, labelTones);
	return {
		bg: `var(--label-tone-${slot}-bg)`,
		text: `var(--label-tone-${slot}-text)`
	};
}

/** CSS custom properties for one lens chip, offset half a ramp away from desks. */
export function lensTone(lensId: string, counts?: Partial<ReaderPaletteCounts>): LabelToneVars {
	const { labelTones } = activeCounts(counts);
	const offset = Math.floor(labelTones / 2);
	const slot =
		lensId in LENS_INDEX
			? (LENS_INDEX[lensId]! + offset) % labelTones
			: stableSlot(`lens:${lensId}`, labelTones);
	return {
		bg: `var(--label-tone-${slot}-bg)`,
		text: `var(--label-tone-${slot}-text)`
	};
}

/** The theme colour for one desk's glyph, in the desks' declared order. */
export function glyphTone(deskId: string): string {
	const slots = 8;
	const slot = deskId in VERTICAL_INDEX ? VERTICAL_INDEX[deskId]! % slots : stableSlot(deskId, slots);
	return `var(--glyph-tone-${slot})`;
}

/** CSS custom properties for one source monogram fill and paired ink. */
export function sourceTone(sourceId: string, counts?: Partial<ReaderPaletteCounts>): LabelToneVars {
	const { sourceSwatches } = activeCounts(counts);
	const slot = stableSlot(sourceId, sourceSwatches);
	return {
		bg: `var(--source-swatch-${slot})`,
		text: `var(--source-swatch-${slot}-text)`
	};
}
