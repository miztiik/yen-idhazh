/** Count distinct lost offers by cause, and rank the publishers and feeds behind a cause. */
import type { SourceOffer } from './article-evidence';
import type { FeedChoice } from './active-feeds';

const bump = (counts: Map<string, number>, key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
const largestFirst = ([a, x]: [string, number], [b, y]: [string, number]) => y - x || a.localeCompare(b);

export function indexArticleLosses(offers: readonly SourceOffer[]) {
	const measuredDays = new Set<string>();
	const losses: SourceOffer[] = [];
	const byReason = new Map<string, SourceOffer[]>();
	for (const offer of offers) {
		measuredDays.add(offer.date);
		if (offer.published || offer.losses.length === 0) continue;
		losses.push(offer);
		for (const reason of offer.losses) {
			const group = byReason.get(reason);
			if (group === undefined) byReason.set(reason, [offer]);
			else group.push(offer);
		}
	}
	const reasons = [...byReason].map(([reason, rows]): [string, number] => [reason, rows.length]).sort(largestFirst);
	return { measuredDays, losses, byReason, reasons };
}

export function rankArticleLosses(
	losses: readonly SourceOffer[], catalog: ReadonlyMap<string, FeedChoice>, limit: number
) {
	const byDay = new Map<string, number>();
	const byPublisher = new Map<string, { id: string; total: number; days: Map<string, number>; feeds: Map<string, number> }>();
	const unmapped = new Map<string, number>();
	for (const offer of losses) {
		bump(byDay, offer.date);
		const id = catalog.get(offer.feed)?.publisher_id;
		if (id === null || id === undefined) {
			bump(unmapped, offer.feed);
			continue;
		}
		const publisher = byPublisher.get(id) ?? { id, total: 0, days: new Map(), feeds: new Map() };
		publisher.total++;
		bump(publisher.days, offer.date);
		bump(publisher.feeds, offer.feed);
		byPublisher.set(id, publisher);
	}
	const leaders = [...byPublisher.values()].sort((a, b) => b.total - a.total || a.id.localeCompare(b.id)).slice(0, limit)
		.map(({ feeds, ...row }) => ({ ...row, feeds: [...feeds].sort(largestFirst) }));
	return { byDay, leaders, unmapped: [...unmapped].sort(largestFirst) };
}
