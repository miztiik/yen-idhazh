/** What did newsrooms file on the latest earlier day a story ran? */
import type { DayForPage } from '../payload/types';
import { byTime, groupByStory, onePerNewsroom, reportOf, type Report, type Story } from './read-stories';

/** Empty when the story did not run before, or that day cannot be read. */
export async function readEarlierReports(
	story: Story,
	load: (date: string) => Promise<DayForPage | null>
): Promise<Report[]> {
	const date = story.ranEarlier.reduce((latest, entry) => (entry.date > latest ? entry.date : latest), '');
	if (date === '') return [];
	const day = await load(date);
	if (day === null) return [];
	const linked = new Set(story.ranEarlier.filter((entry) => entry.date === date).map((entry) => entry.item_id));
	// The whole story of that day counts, not only the reports linked to today's.
	return onePerNewsroom(
		[...groupByStory(day.items).values()]
			.filter((members) => members.some((member) => linked.has(member.item_id)))
			.flatMap((members) => members.map((member) => reportOf(member, date)))
	);
}
