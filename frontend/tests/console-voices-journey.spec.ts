import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LIVE_INDEX_STAMP, type LiveIndex } from '../src/lib/data/live-index';
import { deriveDigestItemId } from '../../packages/common-contracts/src/derive-digest-item-id';
import { expect, test } from './support/browser';
import { buildRows, serveToPage } from './support/ledger-lifecycle';

test('Voices keeps its failures-only preview usable without article rows or JavaScript', async ({ page, browser }) => {
	await page.addInitScript(() => Object.defineProperty(globalThis, '__ARCHIVE_BASE_URL__', { value: '' }));
	await page.goto('/console/voices/');
	const failures = page.locator('[data-console-panel-id="feeds-failed"]');
	await expect(failures.getByRole('heading', { name: 'Feed failures', exact: true })).toBeVisible();
	await expect(failures.getByText('No article fetches were recorded in this span; showing feed reads only.')).toBeVisible();
	const preview = failures.locator('[data-feed-preview="read"]');
	await expect(preview.locator('[data-lede]')).toHaveText('3 of 4 checked feeds failed at least once.');
	await expect(preview.locator('[data-feed-preview-coverage]')).toContainText('recorded on 2 of 14 days');
	await expect(preview).toContainText('7 Aug 2026 to 20 Aug 2026 UTC');
	const health = page.locator('[data-console-panel-id="feed-health"]');
	await expect(health.locator('[data-headline-value]')).toHaveText('2');
	await expect(health.locator('[data-readout-row="Refused or rested"] dd')).toHaveText('4 of 7');
	await health.locator('[data-sliding-option]', { hasText: 'By day' }).click();
	await expect(health.locator('[data-headline-value]')).toHaveText('3');

	await page.locator('[data-window-preset="90"]').click();
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-days', '90');
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-busy', 'false');
	await expect(preview.locator('[data-feed-preview-coverage]')).toContainText('recorded on 2 of 90 days');

	const scriptless = await browser.newContext({ javaScriptEnabled: false });
	try {
		const fallback = await scriptless.newPage();
		await fallback.goto(page.url());
		const panel = fallback.locator('[data-console-panel-id="feeds-failed"]');
		await expect(panel.getByRole('heading', { name: 'Feed failures', exact: true })).toBeVisible();
		const scriptlessPreview = panel.locator('[data-feed-preview="read"]');
		await expect(scriptlessPreview.locator('[data-lede]')).toHaveText('3 of 4 checked feeds failed at least once.');
		await expect(scriptlessPreview.locator('[data-feed-row] strong')).toHaveText(['canary-flaky', 'canary-empty', 'canary-gone']);
		await expect(scriptlessPreview.locator('[data-feed-row="canary-empty"]')).toContainText('2 of 3 recorded reads failed.');
		await expect(scriptlessPreview.getByText('canary-steady', { exact: true })).toHaveCount(0);
		await expect(scriptlessPreview.getByText('canary-polite', { exact: true })).toHaveCount(0);
		const scriptlessHealth = fallback.locator('[data-console-panel-id="feed-health"]');
		await expect(scriptlessHealth.locator('[data-headline-value]')).toHaveText('2');
		await expect(scriptlessHealth.locator('[data-readout-row="Failed"] dd')).toHaveText('1 (14%)');
	} finally {
		await scriptless.close();
	}

	await page.getByRole('tab', { name: 'Ranking' }).click();
	await expect(page).toHaveURL(/\/console\/voices\/ranking\/$/);
	const savedHealth = page.locator('[data-console-panel-id="source-health"]');
	await expect(savedHealth.getByRole('heading', { name: 'Source health and yield' })).toBeVisible();
	await expect(savedHealth.getByRole('link', { name: 'Data Explorer' })).toHaveAttribute(
		'href', /\/console\/data-explorer\/$/
	);
});

test('Voices advances article panels without moving the paired feed comparison or claiming a missing live day', async ({ page, context }, info) => {
	const packed = '2026-08-20';
	const live = '2026-08-22';
	const row = (date: string, sourceId: string, itemId: string) => ({
		date, source_id: sourceId, run_id: `${date}-1`, item_id: itemId, url_key: itemId, stage: 'fetch',
		outcome: 'failed', code: 'http_server_error', tier: 1
	});
	const urlKey = (name: string) => createHash('sha256').update(name).digest('hex');
	const chosen = (date: string, sourceId: string, name: string) => ({
		date, run_id: `${date}-1`, url_key: urlKey(name), feed_id: sourceId,
		ratings: {
			base_article_score: 1, marginal_score: 1, recency_score: 0, feed_authority_score: 1,
			adjustments: ['article_pass_rate', 'substance_quality_score', 'domain_diversity_penalty',
				'feed_diversity_penalty', 'novelty_bonus'].map((term) => ({ term, value: 0 }))
		}
	});
	const siteRoot = info.outputPath('voices-staged');
	const liveRoot = info.outputPath('voices-live');
	await buildRows(siteRoot, 'item-health', [{ covers: packed, rows: [row(packed, 'canary-steady', 'packed-candidate')] }]);
	await buildRows(siteRoot, 'selected-articles', [{ covers: packed, rows: [chosen(packed, 'canary-steady', 'packed-candidate')] }]);
	await buildRows(liveRoot, 'item-health', [{ covers: live, rows: [row(live, 'live-source', 'live-candidate')] }]);
	await buildRows(liveRoot, 'selected-articles', [{ covers: live, rows: [chosen(live, 'live-source', 'live-candidate')] }]);
	const [year, month, day] = live.split('-');
	const folders = { 'item-health': 'item-health', 'selected-articles': 'feed-ingest-plan/selected-articles' };
	const liveFiles = await Promise.all(Object.entries(folders).map(async ([ledger, folder]) => ({
		ledger, folder, bytes: await readFile(join(liveRoot, 'compact', ...folder.split('/'), 'daily', year, month, `${day}.parquet`))
	})));
	const generated = `${live}T12:00:00Z`;
	const manifest: LiveIndex = {
		version: LIVE_INDEX_STAMP, generated_at_utc: generated, max_tail_days: 7,
		ledgers: Object.fromEntries(liveFiles.map(({ ledger, bytes }) => [ledger, { compact_through: packed, days: [
			{ covers: live, rows: 1, bytes: bytes.length, file_sha256: createHash('sha256').update(bytes).digest('hex') }
		] }]))
	};
	let filePresent = true;
	let manifestReads = 0;
	const privateReads: string[] = [];
	page.on('request', (request) => {
		const path = new URL(request.url()).pathname;
		// Feed reads come from the packed record only: never a raw file, never the retired ledger.
		if (/\/state\/(?:raw\/|(?:compact|live)\/feed-health\/)/.test(path)) privateReads.push(path);
	});
	await serveToPage(context, siteRoot, 'item-health');
	await serveToPage(context, siteRoot, 'selected-articles');
	await context.addInitScript(() => Object.defineProperty(globalThis, '__LIVE_BASE_URL__', { value: `${location.origin}/voices-fixture` }));
	await page.route('**/voices-fixture/state/live/index.json', (route) => {
		manifestReads++;
		return route.fulfill({ json: manifest });
	});
	for (const { folder, bytes } of liveFiles) {
		await page.route(`**/voices-fixture/state/live/${folder}/${year}/${month}/${day}.parquet?*`, (route) =>
			filePresent ? route.fulfill({ body: bytes }) : route.fulfill({ status: 404 }));
	}

	await page.goto('/console/voices/');
	const panel = (id: string) => page.locator(`[data-console-panel-id="${id}"]`);
	const failures = panel('feeds-failed');
	await expect(failures.getByText('Live snapshot unavailable for 21 Aug 2026 UTC: no index lists those dates.')).toBeVisible();
	await page.locator('[data-window-preset="1"]').click();
	const compared = failures.locator('[data-chart-name="articles-canary-steady"] [data-tile-state]');
	await expect(compared).toHaveAttribute('aria-label', `${packed}: fetch failures, 1`);
	await expect(failures.locator('[data-failed-source="live-source"]')).toHaveCount(0);
	await expect(failures.locator('[data-feed-reliability]')).toHaveAttribute('data-feed-checked', '4');
	await expect(failures.getByText('Article fetches on 22 Aug 2026 UTC are awaiting feed reads. The last observed feed read was on 20 Aug 2026 UTC.')).toBeVisible();
	const openTab = (name: 'Voices' | 'Ranking') => page.getByRole('tab', { name }).click();
	await openTab('Ranking');
	await panel('why-chosen').scrollIntoViewIfNeeded();
	await expect(panel('why-chosen').getByText(deriveDigestItemId(urlKey('live-candidate')), { exact: true }).first()).toBeVisible();
	await openTab('Voices');

	const dates = page.locator('[data-console-data-dates]');
	await dates.locator('summary').press('Enter');
	await expect(dates.locator('[data-source-kind="live"]')).toHaveText('Live snapshot: 22 Aug 2026 UTC (item-health).');
	await expect(dates.locator('[data-live-snapshot]')).toHaveAttribute('datetime', generated);
	const before = manifestReads;
	filePresent = false;
	await dates.getByRole('button', { name: 'Refresh all telemetry', exact: true }).press('Enter');
	await expect(failures.getByText('Live snapshot unavailable for 22 Aug 2026 UTC: the file did not arrive.')).toBeVisible();
	await expect(failures.getByText(/awaiting feed reads/)).toHaveCount(0);
	await expect(compared).toHaveAttribute('aria-label', `${packed}: fetch failures, 1`);
	await expect(dates.locator('[data-source-kind="live"], [data-live-snapshot]')).toHaveCount(0);
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-days', '1');
	await openTab('Ranking');
	await panel('why-chosen').scrollIntoViewIfNeeded();
	await expect(panel('why-chosen').getByText('Live snapshot unavailable for 22 Aug 2026 UTC: the file did not arrive.')).toBeVisible();
	expect(manifestReads).toBe(before + 1);
	expect(privateReads).toEqual([]);
});
