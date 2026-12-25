/** What share of a call's prompt tokens the model server already had cached, per UTC day.
 *
 * The share is pooled - the day's cached tokens over the day's prompt tokens -
 * because a median of per-article shares is not stable here: a day on which
 * most articles cached nothing has a median of zero while about a quarter of
 * its prompt tokens were cached.
 */
import type { Row } from '../../data/ledger';
import { finiteCell } from '../rates';

/** The recorded CallKind vocabulary, displayed with the current calls first. */
export const PROMPT_CALLS = [
	{ kind: 'summarize', name: 'Summary', historical: false },
	{ kind: 'visual_plan', name: 'Visual planning', historical: false },
	{ kind: 'label', name: 'Label', historical: true },
	{ kind: 'summarize_and_plan', name: 'Summary-and-plan', historical: true }
] as const;

export type CallKind = (typeof PROMPT_CALLS)[number]['kind'];
const CALL_SLOTS = ['label', 'summary'] as const;

export function promptReusePairs(row: Row, kind: CallKind): { input: number; cached: number }[] {
	return CALL_SLOTS.flatMap((slot) => {
		if (row[`${slot}_kind`] !== kind) return [];
		const input = finiteCell(row[`${slot}_input_tokens`]);
		const cached = finiteCell(row[`${slot}_cached_tokens`]);
		return input !== null && cached !== null && Number.isSafeInteger(input) && Number.isSafeInteger(cached) &&
			input > 0 && cached >= 0 && cached <= input ? [{ input, cached }] : [];
	});
}

export interface ReuseDay {
	/** The UTC day, `YYYY-MM-DD`. */
	date: string;
	/** Prompt tokens summed over the day's complete readings. */
	input: number;
	/** Cached tokens summed over those same readings. */
	cached: number;
	/** How many article readings were complete. */
	articles: number;
	/** `100 * cached / input` from the two sums, 0 to 100. */
	share: number;
}

/** Each day that holds a complete reading of one call, oldest first.
 *
 * A reading pairs counters from the same slot and uses that slot's recorded
 * kind, not its name. A day with no complete reading is absent, never a zero.
 */
export function reuseDays(rows: readonly Row[], kind: CallKind): ReuseDay[] {
	const days = new Map<string, { input: number; cached: number; articles: number }>();
	for (const row of rows) {
		if (typeof row.date !== 'string') continue;
		let input = 0;
		let cached = 0;
		for (const pair of promptReusePairs(row, kind)) {
			input += pair.input;
			cached += pair.cached;
		}
		if (input === 0) continue;
		const day = days.get(row.date) ?? { input: 0, cached: 0, articles: 0 };
		days.set(row.date, { input: day.input + input, cached: day.cached + cached, articles: day.articles + 1 });
	}
	return [...days].sort(([a], [b]) => a.localeCompare(b))
		.map(([date, day]) => ({ date, ...day, share: 100 * day.cached / day.input }));
}
