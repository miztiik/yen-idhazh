/** Does every home-page card of a story the list calls hot wear the pill, and does a press open only why? */
import { expect, test, type Locator } from '@playwright/test';
import {
	HOT_STORIES_VERSION, HotStoriesSchema
} from '../../packages/common-contracts/src/schemas/hot-stories.schema';
import { dayReady } from './support/day-ready';

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

test('a listed story wears the hot pill on its cards, a press opens and closes why alone, and a closed or stale list shows none', async ({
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
	// A scroll closes the tooltip, so scroll first and let the scroll event pass before tapping.
	const reach = async (target: Locator) => {
		await target.scrollIntoViewIfNeeded();
		await page.evaluate(() => new Promise((settled) => requestAnimationFrame(() => requestAnimationFrame(settled))));
	};
	await open();
	const top = page.locator('[data-leading] article.story').first();
	const topId = (await top.getAttribute('data-story'))!;
	// The top story can also be a list card, so the card here is another story: one story takes one list entry.
	const card = page.locator(`article.item:not([id="${topId}"])`).first();
	const itemId = (await card.getAttribute('id'))!;
	// A list card, not a second top story: a quiet day leads with only one.
	const other = page.locator(`article.item:not([id="${itemId}"]):not([id="${topId}"])`).first();
	const otherId = (await other.getAttribute('id'))!;
	const date = (await page.locator('h1 time').getAttribute('datetime'))!;
	const pills = page.locator('[data-hot-pill]');
	await expect(pills).toHaveCount(0);

	const listed = (gateOpen: boolean, countedAt: Date) => HotStoriesSchema.parse({
		version: HOT_STORIES_VERSION, counted_at: countedAt.toISOString(), stale_after_hours: 12,
		gate: { open: gateOpen, clean_days: 14, judged_stories: 30, judged_precision: 1 },
		entries: [{
			entry_id: 'chip-export-controls', kind: 'topic', name: 'Chip Export Controls', window_hours: 48,
			reports: 18, outlets: 9, reports_before: 4, outlets_before: 3
		}],
		stories: [
			{ item_id: itemId, date, entry_id: 'chip-export-controls' },
			{ item_id: topId, date, entry_id: 'chip-export-controls' },
			// Listed on another day, so this day's card of the same id wears nothing.
			{ item_id: otherId, date: '2000-01-01', entry_id: 'chip-export-controls' }
		]
	});

	list = listed(true, new Date());
	await open();
	await expect(card.locator('[data-item-classifiers] > :first-child')).toHaveText('Hot topic');
	await expect(top.locator('[data-hot-pill]')).toHaveText('Hot topic');
	await expect(other.locator('[data-hot-pill]')).toHaveCount(0);
	const tooltip = page.getByRole('tooltip');
	const pill = card.locator('[data-hot-pill]');
	await reach(pill);
	await pill.tap();
	await expect(tooltip).toContainText('Chip Export Controls');
	await expect(tooltip).toContainText('18 reports from 9 outlets in 48 hours, up from 4');
	await expect(tooltip).toContainText(/Counted to \d{1,2} [A-Z][a-z]{2} \d\d:\d\d UTC/);
	await pill.tap();
	await expect(tooltip).toHaveCount(0);

	const topPill = top.locator('[data-hot-pill]');
	const opened = top.locator('.toggle');
	await reach(topPill);
	await topPill.tap();
	await expect(tooltip).toContainText('Chip Export Controls');
	await expect(opened).toHaveAttribute('aria-expanded', 'false');
	// The card lifts a pixel under the finger. A locator tap that finds it moving retries with a scroll, and a scroll
	// closes the tooltip before the tap arrives, so this tap goes where the finger already is.
	await topPill.tap({ force: true });
	await expect(tooltip).toHaveCount(0);
	await topPill.blur();
	await topPill.focus();
	await page.keyboard.press('Enter');
	await expect(tooltip).toContainText('Chip Export Controls');
	await expect(opened).toHaveAttribute('aria-expanded', 'false');
	await page.keyboard.press('Escape');
	await expect(tooltip).toHaveCount(0);

	// The card itself still opens, and the Escape that closes why leaves it open.
	await top.locator('h3').tap();
	await expect(opened).toHaveAttribute('aria-expanded', 'true');
	await page.waitForFunction(() => new Promise((still) => {
		const at = scrollY;
		setTimeout(() => still(scrollY === at), 200);
	}));
	await reach(topPill);
	await topPill.tap();
	await expect(tooltip).toContainText('Chip Export Controls');
	await page.keyboard.press('Escape');
	await expect(tooltip).toHaveCount(0);
	await expect(opened).toHaveAttribute('aria-expanded', 'true');

	list = listed(false, new Date());
	await open();
	await expect(pills).toHaveCount(0);

	list = listed(true, new Date(Date.now() - 13 * 3_600_000));
	await open();
	await expect(pills).toHaveCount(0);
	expect(errors).toEqual([]);
});
