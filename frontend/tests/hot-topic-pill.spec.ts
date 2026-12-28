/** Does the home page mark the stories the committed list calls hot, and does a tap open and close why? */
import { expect, test } from '@playwright/test';
import {
	HOT_STORIES_VERSION, HotStoriesSchema
} from '../../packages/common-contracts/src/schemas/hot-stories.schema';
import { dayReady } from './support/day-ready';

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

test('a listed story wears the hot pill, a tap opens and closes why, and a closed or stale list shows none', async ({
	page
}) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error') errors.push(message.text());
	});
	// What the build stages when no run has committed a list.
	let list: unknown = {};
	await page.route('**/topics/hot-stories.json', (route) => route.fulfill({ json: list }));
	const open = async () => {
		const listRead = page.waitForResponse('**/topics/hot-stories.json');
		await page.goto('/');
		await dayReady(page);
		await (await listRead).finished();
		await page.evaluate(() => new Promise((settled) => requestAnimationFrame(() => requestAnimationFrame(settled))));
	};
	await open();
	const card = page.locator('article.item').first();
	const itemId = (await card.getAttribute('id'))!;
	const date = (await page.locator('h1 time').getAttribute('datetime'))!;
	const pill = page.locator('[data-hot-pill]');
	await expect(pill).toHaveCount(0);

	const listed = (gateOpen: boolean, countedAt: Date) => HotStoriesSchema.parse({
		version: HOT_STORIES_VERSION, counted_at: countedAt.toISOString(), stale_after_hours: 12,
		gate: { open: gateOpen, clean_days: 14, judged_stories: 30, judged_precision: 1 },
		entries: [{
			entry_id: 'chip-export-controls', kind: 'topic', name: 'Chip Export Controls', window_hours: 48,
			reports: 18, outlets: 9, reports_before: 4, outlets_before: 3
		}],
		stories: [{ item_id: itemId, date, entry_id: 'chip-export-controls' }]
	});

	list = listed(true, new Date());
	await open();
	await expect(pill).toHaveCount(1);
	await expect(card.locator('[data-item-classifiers] > :first-child')).toHaveText('Hot topic');
	const tooltip = page.getByRole('tooltip');
	// A scroll closes the tooltip, so scroll first and let the scroll event pass before tapping.
	await pill.scrollIntoViewIfNeeded();
	await page.evaluate(() => new Promise((settled) => requestAnimationFrame(() => requestAnimationFrame(settled))));
	await pill.tap();
	await expect(tooltip).toContainText('Chip Export Controls');
	await expect(tooltip).toContainText('18 reports from 9 outlets in 48 hours, up from 4');
	await expect(tooltip).toContainText(/Counted to \d{1,2} [A-Z][a-z]{2} \d\d:\d\d UTC/);
	await pill.tap();
	await expect(tooltip).toHaveCount(0);

	list = listed(false, new Date());
	await open();
	await expect(pill).toHaveCount(0);

	list = listed(true, new Date(Date.now() - 13 * 3_600_000));
	await open();
	await expect(pill).toHaveCount(0);
	expect(errors).toEqual([]);
});
