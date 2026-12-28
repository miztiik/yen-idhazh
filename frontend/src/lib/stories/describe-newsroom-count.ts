/** How does a card say how many newsrooms reported a story? */
import { plural } from '../format';

/** The count over the story's two days, then how many of them are `day`'s ("today", "on 27 Dec"). */
export function describeNewsroomCount(onDay: number, story: number, day: string): string {
	const total = plural(Math.max(onDay, story), 'newsroom', 'newsrooms');
	return story > onDay ? `${total} \u00b7 ${onDay} ${day}` : total;
}
