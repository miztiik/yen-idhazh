/** Which feed-failure preview does the built Voices page carry for a reader without scripts? */
import { chartConfig, consoleConfig } from '$lib/server/config';
import { windowOfDays } from '$lib/charts/viewport';
import { datedFirst, windowRows } from '$lib/server/ledger-rows';
import { reachFromDisk, sliceFromDisk } from '$lib/server/ledger-disk';
import { STATE_ROOT } from '$lib/server/payload';
import { windowDay } from '$lib/server/window-day';
import { routeKnobs } from '$lib/console/route-console';
import { feedHealthQuery } from '$lib/console/queries/voices';
import { feedInput } from '$lib/console/voices/feed-record';
import { feedFailurePreview } from '$lib/console/voices/feed-failure-preview';

export const prerender = true;

export async function load() {
	const day = windowDay();
	const days = consoleConfig().default_window_days;
	const { ledger, columns } = feedHealthQuery;
	const reach = await reachFromDisk(STATE_ROOT, ledger);
	const end = reach.state === 'ok' && reach.through < day ? reach.through : day;
	const table = await windowRows(STATE_ROOT, ledger, windowOfDays(end, days, 'right'), columns,
		(from, to) => sliceFromDisk(STATE_ROOT, ledger, { columns: [...datedFirst(columns)], from, to }));
	const limit = routeKnobs('voices', ['feed_preview_rows']).feed_preview_rows;
	return {
		preview: feedFailurePreview(feedInput(table.rows, table.read), day, days, limit),
		publishedOn: day,
		chart: chartConfig()
	};
}
