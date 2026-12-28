/** Which of one day's stories get a share page, and which reports does each one's card draw? */
import { onePerNewsroom } from '../../src/lib/stories/read-stories';
import type { ShareDay, ShareItem } from './read-share-day';

export interface Report {
	item_id: string;
	source_id: string;
	newsroom: string;
	/** UTC instant, or null when the day records none. */
	time: string | null;
}

export interface SharedStory {
	item_id: string;
	title: string;
	summary: string;
	/** One per newsroom, its first report, as the reading page's chart draws them. */
	reports: Report[];
	/** Newsrooms over the story's two days; never fewer than the reports drawn. */
	storyNewsrooms: number;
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
		const reports = onePerNewsroom(
			groups.get(head)!.map((member) => ({
				item_id: member.item_id,
				source_id: member.source_id,
				newsroom: newsroomOf(member.source_id),
				time: member.published_at
			}))
		);
		if (!leads.has(item.item_id) && !(head === item.item_id && reports.length >= minNewsrooms)) return [];
		return [{
			item_id: item.item_id, title: item.title, summary: item.summary, reports,
			storyNewsrooms: Math.max(reports.length, item.story_newsrooms ?? 0)
		}];
	});
}
