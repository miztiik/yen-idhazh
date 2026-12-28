/** Who reported a story on one day, and when? */
import type { DigestViewItem } from '../payload/types';
import { newsroomOf } from './newsrooms';

export interface Report {
	item_id: string;
	date: string;
	source_id: string;
	source_name: string;
	newsroom: string;
	title: string;
	/** UTC instant, or null when the day recorded none. */
	time: string | null;
}

export interface Story {
	item_id: string;
	date: string;
	title: string;
	summary: string;
	source_id: string;
	source_name: string;
	section: string | null;
	/** This day's reports of the story, oldest first; the story's own is among them. */
	reports: Report[];
	newsrooms: number;
	/** Distinct newsrooms this day and on the last earlier day it ran; never fewer than `newsrooms`. */
	storyNewsrooms: number;
	/** Reports of the same story on earlier days, as the day records them. */
	ranEarlier: { date: string; item_id: string }[];
	newsroomsPreviousDay: number | null;
}

const headOf = (item: DigestViewItem): string => item.same_story_as ?? item.item_id;

type Timed = { item_id: string; time: string | null };

export function byTime(a: Timed, b: Timed): number {
	if (a.time === b.time) return a.item_id < b.item_id ? -1 : 1;
	if (a.time === null || b.time === null) return a.time === null ? 1 : -1;
	return a.time < b.time ? -1 : 1;
}

export function reportOf(item: DigestViewItem, date: string, shared?: Readonly<Record<string, string>>): Report {
	return {
		item_id: item.item_id,
		date,
		source_id: item.source_id,
		source_name: item.source_name,
		newsroom: newsroomOf(item.source_id, shared),
		title: item.title,
		time: item.published_at
	};
}

/** Each newsroom once, with its first report's headline and time. */
export function onePerNewsroom<T extends Timed & { newsroom: string }>(reports: readonly T[]): T[] {
	const first = new Map<string, T>();
	for (const report of [...reports].sort(byTime)) {
		if (!first.has(report.newsroom)) first.set(report.newsroom, report);
	}
	return [...first.values()];
}

/** Every story's reports, keyed by the story that heads each group. */
export function groupByStory(items: readonly DigestViewItem[]): Map<string, DigestViewItem[]> {
	const groups = new Map<string, DigestViewItem[]>();
	for (const item of items) {
		const members = groups.get(headOf(item));
		if (members) members.push(item);
		else groups.set(headOf(item), [item]);
	}
	return groups;
}

/** Every story of the day except those the named items belong to. */
export function readOtherStories(
	day: { date: string; items: readonly DigestViewItem[] },
	itemIds: readonly string[],
	shared?: Readonly<Record<string, string>>
): Story[] {
	const named = new Set(itemIds);
	const heads = [...groupByStory(day.items)]
		.filter(([, members]) => !members.some((member) => named.has(member.item_id)))
		.map(([head]) => head);
	return readStories(day, heads, shared);
}

/** The stories the named items belong to, in the order named; an unknown id is skipped. */
export function readStories(
	day: { date: string; items: readonly DigestViewItem[] },
	itemIds: readonly string[],
	shared?: Readonly<Record<string, string>>
): Story[] {
	const byId = new Map(day.items.map((item) => [item.item_id, item]));
	const groups = groupByStory(day.items);
	return itemIds.flatMap((id) => {
		const item = byId.get(id);
		if (!item) return [];
		const members = groups.get(headOf(item)) ?? [item];
		const reports = onePerNewsroom(members.map((member) => reportOf(member, day.date, shared)));
		return [{
			item_id: item.item_id,
			date: day.date,
			title: item.title,
			summary: item.summary,
			source_id: item.source_id,
			source_name: item.source_name,
			section: item.section_id ?? item.desk ?? item.vertical ?? null,
			reports,
			newsrooms: reports.length,
			storyNewsrooms: Math.max(reports.length, item.story_newsrooms ?? 0),
			ranEarlier: (item.also_ran_earlier ?? []).map(({ date, item_id }) => ({ date, item_id })),
			newsroomsPreviousDay: item.newsrooms_previous_day ?? null
		}];
	});
}
