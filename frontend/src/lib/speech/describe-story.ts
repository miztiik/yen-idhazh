/** What does the voice read for one story, and whose story is it? */
import { paragraphsOf } from '../format';
import type { DigestViewItem } from '../payload/types';
import type { ReadingStory } from './read-stories-aloud';

/** The title is part 0 and each summary paragraph follows, as the card marks them. */
export function describeStory(
	item: Pick<DigestViewItem, 'item_id' | 'title' | 'summary' | 'source_id' | 'source_name'>
): ReadingStory {
	return {
		id: item.item_id,
		title: item.title,
		byline: item.source_name,
		sourceId: item.source_id,
		texts: [item.title, ...paragraphsOf(item.summary)]
	};
}
