/** Recorded endpoints, cumulative costs and article inspection survive the real browser handoff. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from './support/door-page';
import { LIVE_INDEX_STAMP, type LiveIndex } from '../src/lib/data/live-index';
import { dayBefore, THROUGH, packedPipelines, servePipelines, timedRow } from './support/pipelines-ledgers';

test('live shard timings rank recorded windows and work independently, with articles on demand', async ({ page, context }, info) => {
	const errors: string[] = [];
	const evaluationFiles: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
	page.on('response', (response) => { if (response.status() === 404) errors.push(`404 ${response.url()}`); });
	page.on('request', (request) => {
		const path = new URL(request.url()).pathname;
		if (path.includes('/summary-quality-evals/') && path.endsWith('.parquet')) evaluationFiles.push(path);
	});
	const shards = [2, 7, 11, 19, 31, 43, 59];
	const packed = dayBefore(THROUGH, 3);
	const evaluated = dayBefore(THROUGH, 2);
	const gap = dayBefore(THROUGH, 1);
	const began = Date.parse(`${THROUGH}T00:00:00Z`);
	const rows = shards.flatMap((shard, index) => [0, 1].map((article) => {
		const start = began + index * 1000 + article * 2000;
		const cost = (shards.length - index) * 100;
		return timedRow(THROUGH, {
			run_id: `${THROUGH}-2`, item_id: `article-${shard}-${article}`.padEnd(64, 'a'), machine_shard: shard,
			item_started_at: new Date(start).toISOString(),
			item_ended_at: new Date(start + (index + 1) * 5000 + article * 1000).toISOString(),
			queue_wait_ms: article === 0 ? 0 : null,
			item_total_ms: 800 + cost, summarize_ms: 600 + cost, summary_ms: 430 + cost,
			label_kind: 'visual_plan', label_ms: 170, visual_plan_ms: 170, visual_plan_ms_is_estimate: false
		});
	}));
	const root = await packedPipelines(info.outputPath('timeline-packed'), [{ covers: packed, rows: [timedRow(packed)] }]);
	await servePipelines(page, root);
	const liveRoot = await packedPipelines(info.outputPath('timeline-live'), [
		{ covers: evaluated, rows: [timedRow(evaluated)] }, { covers: THROUGH, rows }
	], [{ covers: evaluated, rows: [{ date: evaluated, url_key: 'checked' }] }]);
	const livePrefix = 'pipelines-live-fixture/state/live';
	await context.addInitScript(() => Object.defineProperty(globalThis, '__LIVE_BASE_URL__', {
		value: `${location.origin}/pipelines-live-fixture`
	}));
	async function serveDay(ledger: 'item-health' | 'summary-quality-evals', covers: string, count: number) {
		const [year, month, day] = covers.split('-');
		const file = [year, month, `${day}.parquet`];
		const body = await readFile(join(liveRoot, 'compact', ledger, 'daily', ...file));
		await page.route(`**/${livePrefix}/${ledger}/${file.join('/')}?*`, (route) => route.fulfill({ body }));
		return { covers, rows: count, bytes: body.length, file_sha256: createHash('sha256').update(body).digest('hex') };
	}
	const generated = `${THROUGH}T12:00:00Z`;
	const snapshot: LiveIndex = { version: LIVE_INDEX_STAMP, generated_at_utc: generated, max_tail_days: 7, ledgers: {
		'item-health': { compact_through: packed, days: [
			await serveDay('item-health', evaluated, 1), await serveDay('item-health', THROUGH, rows.length)
		] },
		'summary-quality-evals': { compact_through: packed, days: [
			await serveDay('summary-quality-evals', evaluated, 1)
		] }
	} };
	await page.route(`**/${livePrefix}/index.json`, (route) => route.fulfill({ json: snapshot }));
	const zero = Math.min(...rows.map((row) => Date.parse(String(row.item_started_at))));
	const end = Math.max(...rows.map((row) => Date.parse(String(row.item_ended_at))));
	const expected = shards.map((shard) => {
		const own = rows.filter((row) => Number(row.machine_shard) === shard);
		const start = Math.min(...own.map((row) => Date.parse(String(row.item_started_at))));
		const finished = Math.max(...own.map((row) => Date.parse(String(row.item_ended_at))));
		return { shard, start: start - zero, elapsed: finished - start,
			work: own.reduce((sum, row) => sum + Number(row.item_total_ms), 0), count: own.length };
	});

	await page.goto('/console/');
	const glance = page.locator('[data-glance]');
	const publishedDay = await glance.getAttribute('data-range-to');
	expect(publishedDay).toBeTruthy();
	expect(publishedDay).not.toBe(THROUGH);
	await page.locator('[data-window-preset="7"]').click();
	const failure = page.locator('[data-console-panel-id="failure-mix"]');
	await expect(failure.locator('[data-pipelines-partial]')).toHaveText(
		'Partial record. Includes live snapshot readings. Live snapshot unavailable for 14 Jun 2030 UTC: no index lists those dates.');
	await expect(failure.locator(`[data-series-day="${gap}"]`)).toHaveCount(0);
	await page.locator('#where-the-time-went').scrollIntoViewIfNeeded();
	const writeCoverage = page.locator('[data-console-panel-id="write-cost"] [data-coverage-exception]');
	await expect(writeCoverage).toHaveAttribute('data-range-to', evaluated);
	await expect(writeCoverage).toContainText('Limited by evaluation dates');
	await expect(glance).toHaveAttribute('data-range-to', publishedDay!);
	await expect(page.locator('[data-timing="plot"]')).toHaveAttribute('data-timing-last', THROUGH);
	await expect(page.locator('[data-slowest-run]')).toHaveAttribute('data-slowest-run', `${THROUGH}-2`);
	const dates = page.locator('[data-console-data-dates]');
	await dates.locator('summary').press('Enter');
	await expect(dates.locator(`[data-source-kind="live"][data-range-to="${THROUGH}"]`)).toContainText('item-health');
	await expect(dates.locator(`[data-source-kind="live"][data-range-to="${gap}"]`)).toHaveCount(0);
	await expect(dates.locator('[data-live-snapshot]')).toHaveAttribute('datetime', generated);
	const panel = page.locator('[data-run-timeline]');
	await expect(panel).toHaveAttribute('data-timeline-view', 'elapsed');
	await expect(panel).toHaveAttribute('data-timeline-shards', shards.join(' '));
	await expect(panel.locator('[data-timeline-coverage]')).toContainText(`${shards.length} shards with article records.`);
	await expect(panel.locator('[data-timeline-coverage]')).toContainText('Workers without linked article records are not listed.');
	await expect(panel).toHaveAttribute('data-timeline-span-ms', String(end - zero));
	await expect(panel.locator('[data-timeline-bar]')).toHaveCount(shards.length);
	await expect(panel).not.toContainText('Items at once');
	const drawn = () => panel.locator('[data-timeline-bar]').evaluateAll((bars) => bars.map((bar) => ({
		shard: Number(bar.getAttribute('data-timeline-shard')),
		value: Number(bar.getAttribute('data-timeline-value-ms')),
		start: Number(bar.getAttribute('data-timeline-start-ms'))
	})));
	expect(await drawn()).toEqual([...expected].sort((a, b) => b.elapsed - a.elapsed || a.shard - b.shard)
		.map((row) => ({ shard: row.shard, value: row.elapsed, start: row.start })));
	const first = panel.locator('[data-timeline-bar]').first();
	const track = await first.locator('.track').boundingBox();
	const fill = await first.locator('.fill').boundingBox();
	if (track === null || fill === null) throw new Error('The recorded interval has no drawn geometry.');
	const longest = [...expected].sort((a, b) => b.elapsed - a.elapsed || a.shard - b.shard)[0];
	expect(Math.abs(fill.width - track.width * longest.elapsed / (end - zero))).toBeLessThan(1);
	expect(Math.abs(fill.x - track.x - track.width * longest.start / (end - zero))).toBeLessThan(1);
	await first.scrollIntoViewIfNeeded();
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	await first.hover();
	const tooltip = page.locator('[data-chart-tooltip="run-timeline"]');
	await expect(tooltip).toBeVisible();
	await expect(tooltip.locator('strong')).toHaveText(`Shard ${longest.shard}`);
	await expect(tooltip).toContainText('Recorded window');
	await expect(tooltip).toContainText('Item work');
	await page.keyboard.press('Escape');
	await expect(tooltip).toHaveCount(0);

	await panel.locator('[data-shape-option="work"]').click();
	await expect(panel).toHaveAttribute('data-timeline-view', 'work');
	const byWork = [...expected].sort((a, b) => b.work - a.work || a.shard - b.shard);
	expect(await drawn()).toEqual(byWork.map((row) => ({ shard: row.shard, value: row.work, start: 0 })));
	const inspected = byWork.find((row) => row.count > 1);
	if (inspected === undefined) throw new Error('Article ordering needs a shard with more than one article.');
	await panel.locator(`[data-timeline-shard="${inspected.shard}"]`).getByRole('button').click();
	const details = panel.locator('[data-timeline-details]');
	await expect(details).toHaveAttribute('open', '');
	await expect(details.locator('summary').first()).toContainText(`Shard ${inspected.shard}`);
	await expect(details.locator('[data-timeline-item]')).toHaveCount(inspected.count);
	const costs = await details.locator('[data-timeline-item]').evaluateAll((items) =>
		items.map((item) => Number(item.getAttribute('data-timeline-item-work-ms'))));
	expect(costs).toEqual([...costs].sort((a, b) => b - a));
	await details.getByLabel('Article order').selectOption('start');
	const starts = await details.locator('[data-timeline-item]').evaluateAll((items) =>
		items.map((item) => Number(item.getAttribute('data-timeline-item-start-ms'))));
	expect(starts).toEqual([...starts].sort((a, b) => a - b));
	const firstItem = details.locator('[data-timeline-item]').first();
	const clocks = firstItem.locator('summary .clock');
	await expect(clocks).toHaveText(['Work1.5 s', 'Parked wait0 s', 'Recorded elapsed5 s']);
	await expect(details.locator('[data-timeline-item]').nth(1).locator('summary')).toContainText(/Parked wait\s*Not measured/);
	await firstItem.locator('summary').click();
	await expect(firstItem).toContainText('Parked queue wait');
	await expect(firstItem).toContainText('Call readings are details within the model stage');
	await expect(firstItem.getByText('Visual planning', { exact: true })).toHaveCount(1);
	await expect(firstItem.getByText('0.17 s', { exact: true })).toBeVisible();
	await expect(firstItem).not.toContainText('Label call');
	await firstItem.locator('summary').click();
	await page.setViewportSize({ width: 390, height: 900 });
	await expect(firstItem.locator('details')).not.toHaveAttribute('open', '');
	await expect(clocks.last()).toBeVisible();
	const fits = await firstItem.locator('summary').evaluate((row) => {
		const bounds = row.getBoundingClientRect();
		return [...row.querySelectorAll('.clock')].every((clock) => {
			const { left, right, width } = clock.getBoundingClientRect();
			return width > 0 && left >= bounds.left && right <= bounds.right && right <= window.innerWidth;
		});
	});
	expect(fits).toBe(true);

	await page.goto('/');
	await expect(page.locator('main')).toBeVisible();
	expect(evaluationFiles).toEqual([]);
	expect(errors).toEqual([]);
});
