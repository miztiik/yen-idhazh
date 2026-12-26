/** Which feed reads belong in the built Voices page? */
import { chartConfig, consoleConfig } from '$lib/server/config';
import { windowOfDays } from '$lib/charts/viewport';
import { feedHealthRows } from '$lib/server/ledger-rows';
import { windowDay } from '$lib/server/window-day';
import { feedInput } from '$lib/console/voices/feeds-failed';

export const prerender = true;
export type { FeedDay, FeedDayOutcome, Reliability } from '$lib/feed-health';

export async function load() {
	const knobs = consoleConfig();
	const day = windowDay();
	const feeds = await feedHealthRows(windowOfDays(day, Math.max(...knobs.window_presets), knobs.today_anchor));
	return {
		feedInput: feedInput(feeds),
		publishedOn: day,
		chart: chartConfig()
	};
}
