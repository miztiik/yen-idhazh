/** Which unpublished source decisions, feed reads and voice counts belong in the built Voices page? */
import { chartConfig, consoleConfig } from '$lib/server/config';
import { windowOfDays } from '$lib/charts/viewport';
import { sourceHealthView } from '$lib/server/payload';
import { feedHealthRows } from '$lib/server/ledger-rows';
import { windowDay } from '$lib/server/window-day';
import { retiring } from '$lib/server/source-retiring';
import { classificationLiveData } from '$lib/server/classification-live';
import { feedInput } from '$lib/console/voices/feeds-failed';
import { shapeClassificationData } from '$lib/console/voices/classification-series';

export const prerender = true;
export type { FeedDay, FeedDayOutcome, Reliability } from '$lib/feed-health';
export type { YieldDay } from '$lib/server/source-retiring';
export type { FeedStanding, Standing } from '$lib/console/voices/ranking-discount';

export async function load() {
	const knobs = consoleConfig();
	const day = windowDay();
	const view = sourceHealthView();
	const widest = Math.max(...knobs.window_presets);
	const feeds = await feedHealthRows(windowOfDays(day, widest, knobs.today_anchor));
	return {
		sourceView: view,
		retiring: retiring(view, knobs.source_rows),
		feedInput: feedInput(feeds),
		voices: shapeClassificationData(classificationLiveData(widest), ['publishers']),
		publishedOn: day,
		chart: chartConfig()
	};
}
