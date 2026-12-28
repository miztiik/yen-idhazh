/** Which of one day's stories get a share page, and which reports does each one's card draw? */
import type { ShareDay, ShareItem } from './read-share-day';

export interface Report {
	newsroom: string;
	published_at: string | null;
}

export interface SharedStory {
	item_id: string;
	title: string;
	summary: string;
	reports: Report[];
	newsrooms: number;
}

/** A newsroom is the feed's publisher, or the feed itself where the catalog names none. */
export function newsroomsBySource(
	feeds: readonly { id: string; publisher_id?: string | null }[]
): (sourceId: string) => string {
	const publishers = new Map(feeds.map((feed) => [feed.id, feed.publisher_id ?? feed.id]));
	return (sourceId) => publishers.get(sourceId) ?? sourceId;
}

/** Every lead of the day, and every story group head that enough distinct newsrooms reported. */
export function selectSharedStories(
	day: ShareDay,
	newsroomOf: (sourceId: string) => string,
	minNewsrooms: number
): SharedStory[] {
	const present = new Set(day.items.map((item) => item.item_id));
	const headOf = (item: ShareItem) =>
		item.same_story_as !== null && present.has(item.same_story_as) ? item.same_story_as : item.item_id;
	const groups = new Map<string, ShareItem[]>();
	for (const item of day.items) {
		const head = headOf(item);
		const group = groups.get(head);
		if (group) group.push(item);
		else groups.set(head, [item]);
	}
	const leads = new Set(day.lead_ids);
	return day.items.flatMap((item) => {
		const head = headOf(item);
		const reports = groups.get(head)!.map((member) => ({
			newsroom: newsroomOf(member.source_id),
			published_at: member.published_at
		}));
		const newsrooms = new Set(reports.map((report) => report.newsroom)).size;
		if (!leads.has(item.item_id) && !(head === item.item_id && newsrooms >= minNewsrooms)) return [];
		return [{ item_id: item.item_id, title: item.title, summary: item.summary, reports, newsrooms }];
	});
}
