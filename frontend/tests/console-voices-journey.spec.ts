import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { LIVE_INDEX_STAMP, type LiveIndex } from '../src/lib/data/live-index';
import { configuredCatalog } from '../src/lib/data/configured-catalog';
import { ledgerFolder } from '../src/lib/data/slice-reader';
import { expect, test } from './support/browser';
import { buildRows, serveToPage } from './support/ledger-lifecycle';

test('Voices leaves coverage on its first tab and moves feed work into Content Curation', async ({ page }) => {
	await page.addInitScript(() => Object.defineProperty(globalThis, '__ARCHIVE_BASE_URL__', { value: '' }));
	await page.goto('/console/voices/');
	await expect(page.locator('[data-console-panel-id]')).toHaveCount(2);
	await expect(page.getByRole('heading', { name: 'Top publishers' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Publisher breadth' })).toBeVisible();
	await page.getByRole('tab', { name: 'Classification', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Article kind' })).toBeVisible();
	await page.getByRole('tab', { name: 'Content Curation' }).click();
	await expect(page).toHaveURL(/\/console\/voices\/ranking\/$/);
	await expect(page.getByRole('heading', { name: 'Feed recovery' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Publication by feed' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Article failures by reason' })).toBeVisible();
	await expect(page.locator('#article-failure-reasons + #article-loss-publishers')
		.getByRole('heading', { name: 'Source losses by publisher' })).toBeVisible();
	await expect(page.locator('[data-console-panel-id="source-health"], [data-console-panel-id="top-publishers"]')).toHaveCount(0);
});

test('Content Curation can see live selections and keeps the packed record if a live slice does not arrive', async ({ page, context }, info) => {
	const packed = '2026-08-20';
	const feedPacked = '2026-08-21';
	const live = '2026-08-22';
	const row = (date: string, sourceId: string, itemId: string) => ({
		date, source_id: sourceId, run_id: `${date}-1`, item_id: itemId, url_key: itemId, stage: 'fetch',
		outcome: 'failed', code: 'http_server_error', tier: 1
	});
	const urlKey = (name: string) => createHash('sha256').update(name).digest('hex');
	const chosen = (date: string, sourceId: string, title: string, run = 1) => ({
		date, run_id: `${date}-${run}`, url_key: urlKey(title), feed_id: sourceId, title, publisher_id: sourceId, editorial_rank: 1,
		ratings: {
			base_article_score: 1 / run, marginal_score: 1 / run, recency_score: 0, feed_authority_score: 1 / run,
			adjustments: ['article_pass_rate', 'substance_quality_score', 'domain_diversity_penalty',
				'feed_diversity_penalty', 'novelty_bonus'].map((term) => ({ term, value: 0 }))
		}
	});
	const siteRoot = info.outputPath('voices-staged');
	const liveRoot = info.outputPath('voices-live');
	await buildRows(siteRoot, 'item-health', [{ covers: packed, rows: [row(packed, 'canary-steady', 'packed-candidate')] }]);
	await buildRows(siteRoot, 'selected-articles', [{ covers: packed, rows: [chosen(packed, 'canary-steady', 'Packed selection')] }]);
	await buildRows(siteRoot, 'feed-health-state', [{ covers: feedPacked, rows: [{
		date: feedPacked, run_id: `${feedPacked}-1`, attempt: 1, feed_id: 'older-feed', endpoint_key: 'older-endpoint', article_requests: 2
	}] }]);
	await buildRows(liveRoot, 'item-health', [{ covers: live, rows: [row(live, 'live-source', 'live-candidate')] }]);
	await buildRows(liveRoot, 'selected-articles', [{ covers: live, rows: [
		chosen(live, 'live-source', 'Live selection'), chosen(live, 'live-source', 'Second live selection', 2)
	] }]);
	await buildRows(liveRoot, 'feed-health-state', [{ covers: live, rows: [{
		date: live, run_id: `${live}-1`, attempt: 1, feed_id: 'live-source', endpoint_key: 'live-endpoint',
		publisher_id: 'live-publisher', article_requests: 1000, article_request_outcomes: [
			{ http_status: 403, failure_code: 'http', count: 1 }, { http_status: 200, failure_code: null, count: 999 }
		]
	}] }]);
	const [year, month, day] = live.split('-');
	const folders = Object.fromEntries(['item-health', 'selected-articles', 'feed-health-state']
		.map((ledger) => [ledger, ledgerFolder(configuredCatalog, ledger)]));
	const liveFiles = await Promise.all(Object.entries(folders).map(async ([ledger, folder]) => ({
		ledger, folder, bytes: await readFile(join(liveRoot, 'compact', ...folder.split('/'), 'daily', year, month, `${day}.parquet`))
	})));
	const generated = `${live}T12:00:00Z`;
	const manifest: LiveIndex = {
		version: LIVE_INDEX_STAMP, generated_at_utc: generated, max_tail_days: 7,
		ledgers: Object.fromEntries(liveFiles.map(({ ledger, bytes }) => [ledger, { compact_through: ledger === 'feed-health-state' ? feedPacked : packed, days: [
			{ covers: live, rows: ledger === 'selected-articles' ? 2 : 1, bytes: bytes.length, file_sha256: createHash('sha256').update(bytes).digest('hex') }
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
	await serveToPage(context, siteRoot, 'feed-health-state');
	await context.addInitScript(() => Object.defineProperty(globalThis, '__LIVE_BASE_URL__', { value: `${location.origin}/voices-fixture` }));
	await page.route('**/voices-fixture/state/live/index.json', (route) => {
		manifestReads++;
		return route.fulfill({ json: manifest });
	});
	for (const { folder, bytes } of liveFiles) {
		await page.route(`**/voices-fixture/state/live/${folder}/${year}/${month}/${day}.parquet?*`, (route) =>
			filePresent ? route.fulfill({ body: bytes }) : route.fulfill({ status: 404 }));
	}

	await page.clock.setFixedTime(`${live}T13:00:00Z`);
	await page.goto('/console/voices/ranking/');
	const panel = (id: string) => page.locator(`[data-console-panel-id="${id}"]`);
	await panel('why-chosen').scrollIntoViewIfNeeded();
	await expect(panel('why-chosen').getByText('Live selection', { exact: true })).toBeVisible();
	await expect(panel('selection-scores').locator('[data-percentile-candle] rect')).toBeVisible();
	await panel('selection-scores').getByText('By run', { exact: true }).click();
	await expect(panel('selection-scores').locator('[data-readout-columns]')).toHaveAttribute('data-readout-columns', '3');
	await expect(panel('why-chosen').getByRole('radio', { name: 'By day' })).toBeChecked();
	await expect(panel('why-chosen').getByText('Second live selection', { exact: true })).toBeVisible();
	await panel('article-requests').scrollIntoViewIfNeeded();
	await expect(panel('article-requests').getByText('HTTP 403: forbidden', { exact: true })).toBeVisible();
	await panel('publisher-request-failures').scrollIntoViewIfNeeded();
	await expect(panel('publisher-request-failures').getByText('0.1%', { exact: true })).toBeVisible();
	await expect(panel('publisher-request-failures').getByText('1 of 1,000 requests failed', { exact: true })).toBeVisible();

	await page.clock.setFixedTime(`${live}T14:00:00Z`);
	const resumedLoading = await panel('why-chosen').evaluate(async (host) => {
		let changed = false;
		const observer = new MutationObserver(() => { changed = true; });
		observer.observe(host, { attributes: true, attributeFilter: ['data-panel-record-state'] });
		document.dispatchEvent(new Event('visibilitychange'));
		await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		observer.disconnect();
		return changed;
	});
	expect(resumedLoading).toBe(false);

	const dates = page.locator('[data-console-data-dates]');
	await dates.locator('summary').press('Enter');
	await expect(dates.locator('[data-source-kind="live"]').filter({ hasText: 'selected-articles' })).toBeVisible();
	await expect(dates.locator('[data-live-snapshot]')).toHaveAttribute('datetime', generated);
	const before = manifestReads;
	filePresent = false;
	await dates.getByRole('button', { name: 'Refresh all telemetry', exact: true }).press('Enter');
	await expect(panel('why-chosen').getByText('Live snapshot unavailable for 22 Aug 2026 UTC: the file did not arrive.')).toBeVisible();
	await expect(panel('why-chosen').getByText('Packed selection', { exact: true })).toBeVisible();
	await expect(panel('publisher-request-failures').getByText('No publisher percentage: complete request outcomes are not recorded for this window.')).toBeVisible();
	await expect(dates.locator('[data-source-kind="live"], [data-live-snapshot]')).toHaveCount(0);
	expect(manifestReads).toBe(before + 1);
	expect(privateReads).toEqual([]);
});
