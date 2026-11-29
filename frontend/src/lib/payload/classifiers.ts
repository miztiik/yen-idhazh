/** Map a story's editorial classification slugs to reader-facing pills from config/taxonomy.json. */
import taxonomy from '../../../../config/taxonomy.json' with { type: 'json' };
import type { DigestStance } from './types';

export type ClassifierGroup = 'article_kind' | 'sentiment' | 'stance';

export interface ClassifierPill {
	group: ClassifierGroup;
	id: string;
	axis?: string;
	label: string;
	groupLabel: string;
	question?: string;
	definition?: string;
	detail: string;
}

interface LabelEntry {
	display_name: string;
	definition: string;
}

interface AxisEntry {
	id: string;
	display_name: string;
	question: string;
	decline_id: string;
	poles: Readonly<Record<string, LabelEntry>>;
}

const ARTICLE_KINDS: Readonly<Record<string, LabelEntry>> = Object.fromEntries(
	taxonomy.article_kinds.map((entry) => [
		entry.id,
		{ display_name: entry.display_name, definition: entry.definition }
	])
);

const SENTIMENTS: Readonly<Record<string, LabelEntry>> = Object.fromEntries(
	taxonomy.sentiments.map((entry) => [
		entry.id,
		{ display_name: entry.display_name, definition: entry.definition }
	])
);

const STANCE_AXIS_ORDER: readonly string[] = taxonomy.stance_axes.map((axis) => axis.id);

const STANCE_AXES: Readonly<Record<string, AxisEntry>> = Object.fromEntries(
	taxonomy.stance_axes.map((axis) => [
		axis.id,
		{
			id: axis.id,
			display_name: axis.display_name,
			question: axis.question,
			decline_id: axis.decline_id,
			poles: Object.fromEntries(
				axis.poles.map((pole) => [
					pole.id,
					{ display_name: pole.display_name, definition: pole.definition }
				])
			)
		}
	])
);

const DEFAULT_DECLINE_ID = 'not-applicable';

/** Ordered editorial classification pills for one story, skipping declined stances.
 *
 * Older stories published without Turn 1 classification return an empty list so
 * the card renders nothing and reserves no space. Unknown historical identifiers
 * stay visible rather than disappearing silently.
 */
export function classifierPills(input: {
	article_kind?: string | null;
	sentiment?: string | null;
	stances?: readonly DigestStance[] | null;
}): ClassifierPill[] {
	const pills: ClassifierPill[] = [];

	if (input.article_kind) {
		const entry = ARTICLE_KINDS[input.article_kind];
		pills.push({
			group: 'article_kind',
			id: input.article_kind,
			label: entry?.display_name ?? input.article_kind,
			groupLabel: 'Format',
			definition: entry?.definition,
			detail: entry ? `${entry.display_name}: ${entry.definition}` : input.article_kind
		});
	}

	if (input.sentiment) {
		const entry = SENTIMENTS[input.sentiment];
		pills.push({
			group: 'sentiment',
			id: input.sentiment,
			label: entry?.display_name ?? input.sentiment,
			groupLabel: 'Outcome',
			definition: entry?.definition,
			detail: entry ? `${entry.display_name}: ${entry.definition}` : input.sentiment
		});
	}

	if (input.stances?.length) {
		const byAxis = new Map<string, string>();
		for (const item of input.stances) {
			if (item.axis && item.value) byAxis.set(item.axis, item.value);
		}
		const orderedAxes = [
			...STANCE_AXIS_ORDER.filter((id) => byAxis.has(id)),
			...[...byAxis.keys()].filter((id) => !(id in STANCE_AXES))
		];
		for (const axisId of orderedAxes) {
			const value = byAxis.get(axisId);
			if (!value) continue;
			const axis = STANCE_AXES[axisId];
			const declineId = axis?.decline_id ?? DEFAULT_DECLINE_ID;
			if (value === declineId) continue;
			const pole = axis?.poles[value];
			const label = pole?.display_name ?? value;
			const groupLabel = axis?.display_name ?? axisId;
			const detail = axis
				? `${axis.display_name} (${axis.question}): ${pole?.definition ?? value}`
				: `${axisId}: ${value}`;
			pills.push({
				group: 'stance',
				id: value,
				axis: axisId,
				label,
				groupLabel,
				question: axis?.question || undefined,
				definition: pole?.definition,
				detail
			});
		}
	}

	return pills;
}
