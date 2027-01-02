/** How many of one published day's items did the checker score? */

import type { DigestDay } from '../payload/types';

/** Each published item counts once, however often it was scored; a score for an item the day dropped
 * counts for nothing. A later run that rewrote an item replaced its summary, so only that run's score
 * still answers for it. */
export function countScoredItems(
	day: Pick<DigestDay, 'items' | 'runs'>,
	scores: readonly Readonly<Record<string, string>>[]
): number {
	const published = new Set(day.items.map((item) => item.item_id));
	const runIds = new Map((day.runs ?? []).map((run) => [run.n, run.run_id]));
	const rewrittenBy = new Map(day.items.flatMap((item) =>
		item.updated_by_run == null ? [] : [[item.item_id, runIds.get(item.updated_by_run) ?? null] as const]));
	const scored = new Set<string>();
	for (const { item_id: item, run_id: run } of scores) {
		if (!published.has(item) || (rewrittenBy.has(item) && rewrittenBy.get(item) !== run)) continue;
		scored.add(item);
	}
	return scored.size;
}
