/** Which stories are still developing, and is each growing, holding or cooling? */
import type { StoryBoardConfig } from '../server/config';
import type { Story } from './read-stories';

const HOUR_MS = 3_600_000;

export type DevelopingKnobs = Pick<
	StoryBoardConfig,
	'growing_newsrooms' | 'fresh_hours' | 'fresh_newsrooms' | 'developing_newsrooms' | 'developing_max'
>;

export type Pace = 'growing' | 'holding' | 'cooling';

export interface Developing {
	story: Story;
	pace: Pace;
	word: string;
	note: string;
}

/** Newsrooms whose first report landed within the fresh window before the day was published. */
function freshNewsrooms(story: Story, generatedAt: string | null | undefined, hours: number): number {
	const end = Date.parse(generatedAt ?? '');
	if (Number.isNaN(end)) return 0;
	return story.reports.filter((report) => report.time !== null && end - Date.parse(report.time) <= hours * HOUR_MS)
		.length;
}

/** Whole hours since a newsroom last joined, or null when no time says. */
function quietHours(story: Story, generatedAt: string | null | undefined): number | null {
	const joined = story.reports.flatMap((report) => (report.time === null ? [] : [Date.parse(report.time)]));
	const hours = Math.floor((Date.parse(generatedAt ?? '') - Math.max(...joined)) / HOUR_MS);
	return Number.isFinite(hours) ? hours : null;
}

/** A story that ran before is as wide as its wider day: the current one may still be filling. */
const width = (story: Story): number => Math.max(story.newsrooms, story.newsroomsPreviousDay ?? 0);

function describe(
	story: Story,
	fresh: number,
	quiet: number | null,
	live: boolean,
	knobs: DevelopingKnobs
): Developing {
	const day = live ? 'today' : 'that day';
	const before = story.newsroomsPreviousDay;
	const change = before === null ? null : story.newsrooms - before;
	const state = (pace: Pace, note: string): Developing => ({
		story,
		pace,
		word: { growing: 'Growing', holding: 'Holding', cooling: 'Cooling' }[pace],
		note
	});
	if (fresh >= knobs.fresh_newsrooms) return state('growing', `${fresh} new in ${knobs.fresh_hours} h`);
	if (change !== null && change >= knobs.growing_newsrooms) return state('growing', `${change} more ${day}`);
	if (change !== null && change < 0) {
		// Fewer so far is no sign of cooling until nobody new has joined for a while.
		if (!live) return state('cooling', `${-change} fewer ${day}`);
		if (quiet !== null && quiet >= knobs.fresh_hours) return state('cooling', `no new newsroom in ${quiet} h`);
		return state('holding', `${before} newsrooms earlier`);
	}
	return state('holding', change === 1 ? `1 more ${day}` : 'still running');
}

/**
 * A story that is not a top story and either ran before with enough newsrooms on one of the two
 * days, or is gaining enough of them now. The fastest movers come first, then the widest.
 */
export function developingStories(
	stories: readonly Story[],
	generatedAt: string | null | undefined,
	live: boolean,
	knobs: DevelopingKnobs
): Developing[] {
	return stories
		.map((story) => ({ story, fresh: freshNewsrooms(story, generatedAt, knobs.fresh_hours) }))
		.filter(({ story, fresh }) =>
			(story.ranEarlier.length > 0 && width(story) >= knobs.developing_newsrooms) ||
			fresh >= knobs.fresh_newsrooms
		)
		.sort((a, b) =>
			Number(b.fresh >= knobs.fresh_newsrooms) * b.fresh - Number(a.fresh >= knobs.fresh_newsrooms) * a.fresh ||
			width(b.story) - width(a.story)
		)
		.slice(0, knobs.developing_max)
		.map(({ story, fresh }) => describe(story, fresh, quietHours(story, generatedAt), live, knobs));
}
