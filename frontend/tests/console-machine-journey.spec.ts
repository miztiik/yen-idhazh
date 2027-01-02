/** Exercise Hardware's static entries, real tab reads, and one linked chart selection. */
import { expect, test, type Page } from './support/browser';

const CANARY_UTC = new Date('2026-08-20T12:00:00Z');
const NATIVE = /\/state\/(?:compact|raw)\/(?:item-health|host-fingerprint|run-shards|task-performance)\//;
const hostIndexes = /\/state\/compact\/(?:host-fingerprint|task-performance)\/index\/[^/]+\.json/;
const panel = (page: Page, id: string) => page.locator(`[data-console-panel-id="${id}"]`);

test.beforeEach(async ({ context, page }) => {
	await context.addInitScript(() => {
		Object.defineProperty(globalThis, '__ARCHIVE_BASE_URL__', { value: '' });
		Object.defineProperty(globalThis, '__LIVE_BASE_URL__', { value: '' });
	});
	await page.clock.setFixedTime(CANARY_UTC);
});

test('Hardware isolates native reads by tab and keeps the window and linked pin', async ({ page }) => {
	const native: string[] = [];
	const errors: string[] = [];
	const hostIndex = /\/state\/compact\/host-fingerprint\/index\/daily\.json/;
	let failingHostIndex = false;
	page.on('request', (request) => {
		if (NATIVE.test(request.url())) native.push(request.url());
		if (/\/(?:run|plan)\.json|\/state\/.*prompt/.test(request.url())) errors.push(`Unexpected private read: ${new URL(request.url()).pathname}`);
	});
	page.on('pageerror', (error) => errors.push(error.message));
	page.on('console', (message) => {
		if (message.type() === 'error' && !(failingHostIndex && hostIndex.test(message.location().url))) errors.push(message.text());
	});
	page.on('response', (response) => {
		if (response.status() === 404) errors.push(`404 ${new URL(response.url()).pathname}`);
	});

	await page.goto('/console/machine/runners/');
	await expect(page.locator('#console-route-title')).toHaveText('Hardware');
	const placements = panel(page, 'platform-mix');
	await expect(placements.locator('[data-chart-name="runner-placements-by-run"]')).toBeVisible();
	await expect(placements).toContainText('including retries');
	await placements.getByRole('button', { name: 'DuckDB Query' }).click();
	const drawer = placements.locator('[data-panel-query-popover]');
	await expect(drawer.locator('code')).toHaveCount(1);
	await expect(drawer).toContainText('host-fingerprint');
	await drawer.getByRole('button', { name: 'Close query' }).click();
	const jobs = placements.locator('[data-kpi-value]');
	const recorded = await jobs.innerText();
	failingHostIndex = true;
	await page.route(hostIndex, (route) => route.abort('failed'));
	await placements.getByRole('button', { name: 'Refresh', exact: true }).click();
	await expect(placements).toContainText('This panel could not refresh. Its prior reading is unchanged.');
	await expect(jobs).toHaveText(recorded);
	await page.unroute(hostIndex);
	failingHostIndex = false;
	await placements.getByRole('button', { name: 'Refresh', exact: true }).click();
	await expect(placements.locator('[data-panel-refresh-status]')).toHaveText('Refreshed');
	await expect(placements).not.toContainText('This panel could not refresh.');
	const throughput = panel(page, 'serving-throughput');
	await expect(throughput.locator('[data-serving-lane-reading]').first()).toContainText('tok/s');
	const on = throughput.locator('[data-serving-processor][data-selected="true"]');
	for (let left = await on.count(); left > 0; left -= 1) await on.first().click();
	await expect(on).toHaveCount(1);
	await throughput.getByRole('button', { name: 'DuckDB Query' }).click();
	const servingQueries = throughput.locator('[data-panel-query-popover]');
	await expect(servingQueries.locator('code')).toHaveCount(3);
	await expect(servingQueries).toContainText('CAST(to_json("process_measurements") AS VARCHAR)');
	await servingQueries.getByRole('button', { name: 'Close query' }).click();
	expect(native.some((url) => url.includes('/host-fingerprint/') && new URL(url).pathname.endsWith('.parquet'))).toBe(true);
	expect(native.some((url) => url.includes('/item-health/') || url.includes('/run-shards/'))).toBe(false);
	await page.locator('[data-window-preset="1"]').click();
	await placements.getByRole('button', { name: 'DuckDB Query' }).click();
	await expect(drawer.getByText('Panel window: 2026-08-20 to 2026-08-20 UTC')).toBeVisible();
	await drawer.getByRole('button', { name: 'Close query' }).click();
	await page.locator('[data-window-preset="7"]').click();
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-days', '7');

	await page.getByRole('tab', { name: 'CPU/RAM Use' }).click();
	await expect(page).toHaveURL(/\/console\/machine\/resource-use\/$/);
	await expect(placements).toHaveCount(0);
	await expect(page.locator('[data-console-panel-id]').last()).toHaveAttribute('data-console-panel-id', 'shard-memory');
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-days', '7');

	await page.getByRole('tab', { name: 'Model performance' }).click();
	await expect(page).toHaveURL(/\/console\/machine\/model-performance\/$/);
	await expect(panel(page, 'shard-memory')).toHaveCount(0);
	const prompt = panel(page, 'context-headroom');
	await expect(prompt.locator('[data-lede] [data-kpi-value]')).toHaveText('1,049 tokens in the largest call');
	await expect(prompt.locator('[data-slot-capacity-line]').first()).toBeAttached();
	await expect(panel(page, 'prompt-length-extremes').locator('[data-percentile-candle]').first()).toBeVisible();
	const cache = panel(page, 'prompt-reuse');
	const tokens = panel(page, 'read-against-written');
	const read = tokens.locator('svg[data-chart-name="paired-read"]');
	await expect(read).toBeVisible();
	await expect(read).toHaveAttribute('aria-label', /total tokens per run/);
	await expect(cache.locator('[data-pin-chip]')).toHaveCount(0);
	await expect(tokens.locator('[data-chart-selection-cap]')).toHaveCount(0);
	await expect(tokens.getByRole('button', { name: 'DuckDB Query' })).toBeVisible();
	await tokens.getByRole('button', { name: 'Refresh', exact: true }).click();
	await expect(tokens.locator('[data-panel-refresh-status]')).toHaveText('Refreshed');
	const readHeadline = tokens.locator('[data-kpi-value]').first();
	const newest = await readHeadline.innerText();
	await read.press('ArrowLeft');
	await read.press('Enter');
	await expect(cache.locator('[data-pin-chip]').filter({ visible: true })).toHaveCount(2);
	const pinned = tokens.locator('[data-pin-chip]');
	await expect(pinned).toHaveCount(2);
	await expect(pinned.first()).toContainText(' run ');
	await expect(pinned.first()).toHaveText(await cache.locator('[data-pin-chip]').first().innerText());
	await expect(tokens.locator('[data-chart-selection-cap]')).toHaveCount(2);
	await read.press('Enter');
	await expect(cache.locator('[data-pin-chip]')).toHaveCount(0);
	await expect(tokens.locator('[data-chart-selection-cap]')).toHaveCount(0);
	await read.blur();
	await expect(readHeadline).toHaveText(newest);
	await read.press('Enter');
	await cache.locator('[data-pin-chip]').first().click();
	await expect(pinned).toHaveCount(0);
	await expect(tokens.locator('[data-chart-selection-cap]')).toHaveCount(0);
	await expect(tokens.getByText('Median per article', { exact: true })).toHaveCount(0);
	await expect(tokens.locator('svg[data-chart-name="paired-written"]')).toHaveAttribute('aria-label', /total tokens per run/);
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-days', '7');
	await page.setViewportSize({ width: 390, height: 844 });
	const mobileTitle = await tokens.locator('.panel-title-row').boundingBox();
	const mobileGrain = await tokens.locator('.panel-head > .panel-actions [data-sliding-groove]').boundingBox();
	const mobileControls = await tokens.locator('[data-panel-controls]').boundingBox();
	expect(mobileTitle).not.toBeNull();
	expect(mobileGrain).not.toBeNull();
	expect(mobileControls).not.toBeNull();
	expect(mobileGrain!.y).toBeGreaterThanOrEqual(mobileTitle!.y + mobileTitle!.height);
	expect(mobileGrain!.x).toBeCloseTo(mobileTitle!.x, 0);
	expect(mobileGrain!.height).toBeGreaterThanOrEqual(44);
	expect(mobileGrain!.x + mobileGrain!.width).toBeLessThan(mobileControls!.x);
	const extremes = panel(page, 'prompt-length-extremes');
	await expect(extremes.locator('[data-prompt-extreme="used"]')).toContainText('Largest summary input');
	await expect(extremes.locator('[data-prompt-extreme="used"] [data-kpi-value]')).toHaveText('900');
	await expect(extremes.locator('[data-prompt-extreme="left"]')).toContainText('Left for its response');
	await expect(extremes.locator('[data-prompt-extreme="left"] [data-kpi-value]')).toHaveText('31,868');
	const promptChart = prompt.locator('svg[data-chart-name="context-headroom"]');
	await expect.poll(() => promptChart.evaluate((node) => {
		const axis = [...node.querySelectorAll('text[text-anchor="end"]:not([data-day-axis])')];
		return axis.length > 0 && axis.every((tick) =>
			(tick as SVGGraphicsElement).getBBox().x >= 0 && tick.textContent !== null && /\d/.test(tick.textContent));
	})).toBe(true);
	expect(errors).toEqual([]);
});

test('Refresh does not wait for the token warnings, which read days older than the window', async ({ page }) => {
	// The canary's item record is in August, inside the default window, plus one July day.
	const olderDays = /\/state\/compact\/item-health\/(?:monthly\/2026\/07|daily\/2026\/07\/\d\d)\.parquet/;
	let held = 0;
	let release = () => {};
	const released = new Promise<void>((resolve) => { release = resolve; });
	await page.route(olderDays, async (route) => { held += 1; await released; await route.continue(); });
	await page.goto('/console/machine/model-performance/');
	const tokens = panel(page, 'read-against-written');
	await expect(tokens.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
	await expect(tokens).toContainText('checking');
	await expect.poll(() => held).toBeGreaterThan(0);
	release();
	await expect(tokens).not.toContainText('checking');
});

test('A missing Runners record leaves the selected view usable and legacy bookmarks open the canonical tab', async ({ page }) => {
	await page.setViewportSize({ width: 1366, height: 900 });
	await page.route(hostIndexes, (route) => route.fulfill({ status: 404, body: '' }));
	await page.goto('/console/machine/runners/');
	await expect(page.locator('[data-console-panels="machine"]')).toHaveAttribute('data-route-state', 'missing');
	await expect(panel(page, 'platform-mix')).toContainText('Not published yet.');
	await expect(page.getByRole('tab', { name: 'Model performance' })).toBeVisible();

	await page.goto('/console/machine/?tab=model-cost');
	await expect(page).toHaveURL(/\/console\/machine\/model-performance\/$/);
	await expect(panel(page, 'context-headroom')).toBeVisible();
	await expect(panel(page, 'platform-mix')).toHaveCount(0);
	const resources = page.locator('[data-console-contents-link="task-resources"]').first();
	await expect(resources).toHaveAttribute('href', '/console/machine/resource-use/#task-resources');
	await resources.press('Enter');
	await expect(page).toHaveURL(/\/console\/machine\/resource-use\/#task-resources$/);
	await page.reload();
	await expect(panel(page, 'shard-memory')).toBeVisible();
	await page.goBack();
	await expect(page).toHaveURL(/\/console\/machine\/model-performance\/$/);
	await page.goto('/console/machine/#what-the-model-spends');
	await expect(page).toHaveURL(/\/console\/machine\/model-performance\/#model-usage$/);
});

test('A static Hardware deep link renders its panel shells without embedded ledger rows', async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	try {
		const page = await context.newPage();
		const response = await page.goto('/console/machine/resource-use/');
		expect(response?.status()).toBe(200);
		await expect(page.getByRole('tab', { name: 'CPU/RAM Use' })).toHaveAttribute('aria-selected', 'true');
		await expect(panel(page, 'shard-memory')).toBeVisible();
		await expect(panel(page, 'platform-mix')).toHaveCount(0);
		expect(await response!.text()).not.toMatch(/"process_measurements"|"machine_memory_available_min_kib"|"rows":\[/);
	} finally {
		await context.close();
	}
});
