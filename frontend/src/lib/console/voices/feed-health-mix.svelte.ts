/** Which counts does the feed health panel draw before and after the browser reads the record? */
import type { ChartConfig } from '../../server/config';
import type { HardwareGrain } from '../machine/hardware-slots';
import type { Range } from '../queries/window';
import { feedSlots, feedsRecorded, type FeedSlot } from './failing-feed-counts';
import { feedResults } from './feed-record';
import { useMixView } from './mix-view.svelte';
import { datesOf, evidenceOf, rowsOf, stateOf, type Answer } from './record';

export interface FeedHealthSource {
	readonly answer: Answer;
	readonly range: Range | null;
	/** What the built page counted over the default window; null once another window is chosen. */
	readonly built: Readonly<Record<HardwareGrain, readonly FeedSlot[]>> | null;
	readonly mounted: boolean;
}

/** Call during component setup. */
export function useFeedHealthMix(source: () => FeedHealthSource, floor: number, chart: () => ChartConfig) {
	return useMixView<FeedSlot>(() => {
		const { answer, range, built, mounted } = source();
		if (answer === 'pending' && built !== null) {
			return { days: built.day.length, slots: (grain) => built[grain], state: 'ready', loading: mounted, notes: [] };
		}
		const calendar = range === null ? [] : datesOf(range);
		const results = feedResults(rowsOf(answer));
		return {
			days: calendar.length, slots: (grain) => feedSlots(results, calendar, grain),
			state: stateOf(answer), loading: false, notes: evidenceOf(answer, range)
		};
	}, feedsRecorded, floor, chart);
}
