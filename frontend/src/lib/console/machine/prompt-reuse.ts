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

type CallKind = (typeof PROMPT_CALLS)[number]['kind'];
const CALL_SLOTS = ['label', 'summary'] as const;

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
		for (const slot of CALL_SLOTS) {
			if (row[`${slot}_kind`] !== kind) continue;
			const prompt = finiteCell(row[`${slot}_input_tokens`]);
			const reused = finiteCell(row[`${slot}_cached_tokens`]);
			if (prompt === null || reused === null || !Number.isSafeInteger(prompt) || !Number.isSafeInteger(reused) ||
				prompt <= 0 || reused < 0 || reused > prompt) continue;
			input += prompt;
			cached += reused;
		}
		if (input === 0) continue;
		const day = days.get(row.date) ?? { input: 0, cached: 0, articles: 0 };
		days.set(row.date, { input: day.input + input, cached: day.cached + cached, articles: day.articles + 1 });
	}
	return [...days].sort(([a], [b]) => a.localeCompare(b))
		.map(([date, day]) => ({ date, ...day, share: 100 * day.cached / day.input }));
}
