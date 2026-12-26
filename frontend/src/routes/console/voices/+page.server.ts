/** Which unpublished source decisions, scriptless feed preview and voice counts belong in the built Voices page? */
import { chartConfig, consoleConfig } from '$lib/server/config';
import { windowOfDays } from '$lib/charts/viewport';
import { sourceHealthView } from '$lib/server/payload';
import { feedHealthRows } from '$lib/server/ledger-rows';
import { windowDay } from '$lib/server/window-day';
import { retiring } from '$lib/server/source-retiring';
import { classificationLiveData } from '$lib/server/classification-live';
import { routeKnobs } from '$lib/console/route-console';
import { feedInput } from '$lib/console/voices/feeds-failed';
import { feedFailurePreview } from '$lib/console/voices/feed-failure-preview';
import { keepDrawableRuns, shapeClassificationData } from '$lib/console/voices/classification-series';
import { feedHealthData } from '$lib/console/voices/feed-health-series';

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
	const { feed_preview_rows: previewRows } = routeKnobs('voices', ['feed_preview_rows']);
	const feedRead = feedInput(feeds);
	return {
		sourceView: view,
		retiring: retiring(view, knobs.source_rows),
		// The panels read feed-health in the browser. These draw until it answers, and without JavaScript.
		feedPreview: feedFailurePreview(feedRead, day, knobs.default_window_days, previewRows),
		feedSeries: { days: keepDrawableRuns(feedHealthData(feedRead.results).days) },
		voices: shapeClassificationData(classificationLiveData(widest), ['publishers']),
		publishedOn: day,
		chart: chartConfig()
	};
}
