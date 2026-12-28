/** Does an event's thread list every link of a story cluster, even two that read the same? */
import { test, expect } from './support/browser';
import { clientCode, drawClient } from './support/console-window/client-render';
import { chartConfig } from '../src/lib/server/config';

let code: string;
test.beforeAll(async () => {
	code = await clientCode([['TopicEventThread', './src/routes/console/judgement/TopicEventThread.svelte']]);
});

test('a cluster that follows two clusters of one name lists both links', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	const cluster = (cluster_id: string, name: string, day: string) => ({
		cluster_id, name, at: `${day}T06:00:00.000Z`, last_at: `${day}T07:00:00.000Z`, reports: 2,
		event_id: 'event-a', event_name: 'Port quake'
	});
	const follows = (target_id: string) => ({
		kind: 'follows', source_id: 'later', target_id, weight: 0.8, weight_version: 'r1'
	});
	await page.setViewportSize({ width: 390, height: 844 });

	await drawClient(page, code, 'TopicEventThread', {
		event: {
			event_id: 'event-a', topic_id: null, name: 'Port quake', state: 'active', half_life_days: 2, reports: 6,
			activity: [1], states: [], five_w1h: [], clusters_left_out: 0,
			clusters: [
				cluster('first', 'Aftershock hits port', '2026-08-18'),
				cluster('second', 'Aftershock hits port', '2026-08-19'),
				cluster('later', 'Port reopens', '2026-08-20')
			],
			links: [follows('first'), follows('second')]
		},
		relationVersion: 'r1', height: 160, chart: chartConfig()
	});

	await expect(page.locator('.dated li').last().locator('.link')).toHaveText(
		['follows "Aftershock hits port"', 'follows "Aftershock hits port"']);
	expect(errors).toEqual([]);
});
