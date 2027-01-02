/** Read the canary day's Thinkle run on its own page and as an Operations tab, then a window without one. */
import { expect, test, type Page } from './support/browser';

const CANARY_UTC = new Date('2026-08-20T12:00:00Z');
const PANELS = ['thinkle-runs-by-day', 'thinkle-verdicts', 'thinkle-choice', 'thinkle-score-spread', 'thinkle-influence'];
const panel = (page: Page, id: string) => page.locator(`[data-console-panel-id="${id}"]`);

test.beforeEach(async ({ context }) => {
	await context.addInitScript(() => {
		Object.defineProperty(globalThis, '__ARCHIVE_BASE_URL__', { value: '' });
		Object.defineProperty(globalThis, '__LIVE_BASE_URL__', { value: '' });
	});
});

test('Thinkle draws every panel from the canary run, on its page and in Operations', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
	await page.clock.setFixedTime(CANARY_UTC);

	await page.goto('/console/thinkle/');
	await expect(panel(page, 'thinkle-runs-by-day').locator('[data-thinkle-sentence]'))
		.toContainText('Passed. Readers do not see it yet.');
	await expect(panel(page, 'thinkle-verdicts')).toContainText('out of 100');
	await expect(panel(page, 'thinkle-choice').locator('[data-thinkle-counts]'))
		.toContainText('12 stories in the day, 4 set aside, 8 eligible, 8 screened by the model, 2 read by the pick.');
	await expect(panel(page, 'thinkle-choice')).toContainText('Faster permits will need one extra form');
	await expect(panel(page, 'thinkle-choice').locator('[data-thinkle-written]'))
		.toContainText('Ferry timetable to be reviewed again');
	await expect(panel(page, 'thinkle-score-spread').locator('[data-thinkle-top]')).toContainText('1 of 1 times');
	await expect(panel(page, 'thinkle-influence').locator('[data-thinkle-waiting]')).toContainText('1 so far');

	await page.goto('/console/operations/thinkle/');
	for (const id of PANELS) await expect(panel(page, id)).toBeVisible();
	expect(errors).toEqual([]);
});

test('Thinkle says when its days hold no run', async ({ page }) => {
	await page.clock.setFixedTime(new Date('2026-12-01T12:00:00Z'));
	await page.goto('/console/thinkle/');
	await expect(panel(page, 'thinkle-runs-by-day')).toContainText(/No Thinkle run (in these \d+ days|has been recorded)\./);
});
