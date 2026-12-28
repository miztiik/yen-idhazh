/** Which configured feeds have not been retired at their current endpoint? */
import type { Row } from '../../../data/ledger';
import { orderedFeedRows } from './feed-evidence';

export type FeedChoice = { id: string; title: string; publisher_id: string | null; weight: number; endpoint_key: string };

export function activeFeeds(catalog: readonly FeedChoice[], rows: readonly Row[]) {
	const endpoints = new Map(catalog.map(({ id, endpoint_key }) => [id, endpoint_key]));
	const latest = new Map<string, Row>();
	for (const row of orderedFeedRows(rows)) {
		if (typeof row.feed_id === 'string' && typeof row.endpoint_key === 'string'
			&& endpoints.get(row.feed_id) === row.endpoint_key) latest.set(row.feed_id, row);
	}
	const available = catalog.flatMap((feed) => {
		const availability = latest.get(feed.id)?.availability;
		return availability === 'retired' ? [] : [{ ...feed, resting: availability === 'resting' }];
	});
	const names = Map.groupBy(available, ({ title }) => title);
	return available.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)).map((feed) => {
		const name = (names.get(feed.title)?.length ?? 0) > 1 ? `${feed.title} (${feed.id})` : feed.title;
		return { ...feed, label: feed.resting ? `${name} (resting)` : name };
	});
}

export type ActiveFeed = ReturnType<typeof activeFeeds>[number];
