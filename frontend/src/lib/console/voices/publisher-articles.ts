/** Which publisher did the planner record for each published article, and how many does each carry? */
import type { Row } from '../../data/slice-shapes';

const articleKey = (row: Row) => `${row.run_id}|${row.url_key}`;

/** A publication takes the publisher its selection recorded in the same run; today's source list is never consulted. */
export function withPublishers(published: readonly Row[], selected: readonly Row[]): Row[] {
	const publisherOf = new Map(selected.map((row) => [articleKey(row), row.publisher_id]));
	return published.map((row) => ({ ...row, publisher_id: publisherOf.get(articleKey(row)) ?? null }));
}

export interface PublisherTally {
	readonly counts: ReadonlyMap<string, number>;
	readonly articles: number;
	readonly identified: number;
}

export function publisherTally(rows: readonly Row[]): PublisherTally {
	const counts = new Map<string, number>();
	let identified = 0;
	for (const { publisher_id: id } of rows) {
		if (typeof id !== 'string' || id === '') continue;
		counts.set(id, (counts.get(id) ?? 0) + 1);
		identified += 1;
	}
	return { counts, articles: rows.length, identified };
}

/** Below this share of identified articles, a publisher count or share would mislead. */
export function namesEnough({ articles, identified }: PublisherTally, minPct: number): boolean {
	return articles > 0 && identified * 100 >= articles * minPct;
}
