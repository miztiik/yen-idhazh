/** What does the built Voices page carry about feeds before the browser reads the record itself? */
import { chartConfig, consoleConfig } from '$lib/server/config';
import { windowOfDays } from '$lib/charts/viewport';
import { datedFirst, windowRows } from '$lib/server/ledger-rows';
import { reachFromDisk, sliceFromDisk } from '$lib/server/ledger-disk';
import { STATE_ROOT } from '$lib/server/payload';
import { windowDay } from '$lib/server/window-day';
import { routeKnobs } from '$lib/console/route-console';
import { feedHealthQuery } from '$lib/console/queries/voices';
import { windowRange } from '$lib/console/queries/window';
import { feedSlots } from '$lib/console/voices/failing-feed-counts';
import { feedInput } from '$lib/console/voices/feed-record';
import { feedFailurePreview } from '$lib/console/voices/feed-failure-preview';
import { datesOf } from '$lib/console/voices/record';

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
	const input = feedInput(table.rows, table.read);
	const calendar = table.read.state === 'read' && reach.state === 'ok' && reach.first <= end
		? datesOf(windowRange(days, end, reach.first)) : null;
	return {
		preview: feedFailurePreview(input, day, days, limit),
		feedSlots: calendar === null ? null
			: { run: feedSlots(input.results, calendar, 'run'), day: feedSlots(input.results, calendar, 'day') },
		publishedOn: day,
		chart: chartConfig()
	};
}
