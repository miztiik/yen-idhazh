/** Real native request epochs, refused preferences and integrated canary smoke. */
import { expect, test } from './support/door-page';
import { defaultDays, hydrated, setWindow } from './support/console-window/controls';
import { FIRST, THROUGH, dayBefore, nativeRow, timedRow, packedPipelines, servePipelines, settled } from './support/pipelines-ledgers';
import { routeConsoles } from '../src/lib/server/config';
import { buildRows, serveToPage } from './support/ledger-lifecycle';
import { shortDate } from '../src/lib/format';
let root: string;
test.beforeAll(async () => {
	const days = Math.round((Date.parse(`${THROUGH}T00:00:00Z`) - Date.parse(`${FIRST}T00:00:00Z`)) / 86_400_000);
	const dates = Array.from({ length: days + 1 }, (_, index) => dayBefore(THROUGH, days - index));
	root = await packedPipelines('lifecycle', [
		...dates.map((date) => ({ covers: date, rows: date < dayBefore(THROUGH, 7) && date !== dayBefore(THROUGH, defaultDays()) ? [] : [timedRow(date, {
			url_key: `url-${date}`, element_class: 'narrative', elements_found: 0, span_integrity: true
		}), nativeRow(date, { item_id: 'failed', url_key: `failed-${date}`, stage: 'fetch',
			outcome: 'failed', code: 'timeout', failed_rule: 'timeout' })] }))
	], dates.map((date) => ({ covers: date, rows: date < dayBefore(THROUGH, 7) ? [] : [{ date, url_key: `url-${date}`, extraction_suspect: false }] })));
});

test('denied session storage does not prevent native loads', async ({ page }) => {
	await servePipelines(page, root);
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(String(error)));
	await page.addInitScript(() => {
		Object.defineProperty(window, 'sessionStorage', {
			configurable: true, get() { throw new DOMException('Session denied', 'SecurityError'); }
		});
	});
	await page.goto('/console/');
	await hydrated(page);
	await settled(page);
	await setWindow(page, 7);
	await settled(page);
	await page.locator('#where-the-time-went').scrollIntoViewIfNeeded();
	await expect(page.locator('[data-duration-cohort]')).toContainText('7 of 14 recorded item clocks');
	await expect(page.locator('[data-console-panel="What one more article costs"]')).toBeVisible();
	expect(errors).toEqual([]);
});

test('a late wide response cannot replace a short request or fabricate a short record', async ({ page }) => {
	await servePipelines(page, root);
	await page.goto('/console/');
	await hydrated(page);
	await settled(page);
	await setWindow(page, 1);
	await settled(page);
	let release!: () => void;
	const held = new Promise<void>((resolve) => release = resolve);
	let requested = false;
	const older = dayBefore(THROUGH, defaultDays()).replaceAll('-', '/');
	await page.route((url) => url.pathname.endsWith(`/state/compact/item-health/daily/${older}.parquet`), async (route) => {
		requested = true;
		await held;
		await route.fallback();
	});
	await setWindow(page, 30);
	await expect.poll(() => requested).toBe(true);
	await setWindow(page, 1);
	await settled(page);
	const dates = page.locator('[data-console-data-dates]');
	await dates.locator('summary').click();
	await dates.getByRole('button', { name: 'Refresh telemetry' }).click();
	await expect(dates.getByRole('button', { name: 'Refresh telemetry' })).toBeEnabled();
	await settled(page);
	const arrived = page.waitForResponse((response) => response.url().includes(`${older}.parquet`));
	release();
	await arrived;
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	await page.locator('#where-the-time-went').scrollIntoViewIfNeeded();
	await expect(page.locator('[data-duration-cohort]')).toContainText('1 of 2 recorded item clocks');
	const staged = dates.locator('[data-source-kind="staged"]').filter({ hasText: 'item-health' });
	await expect(staged).toHaveAttribute('data-range-from', THROUGH);
	await setWindow(page, 90);
	await settled(page);
	await expect(staged.filter({ hasText: '18 Mar 2030 - 15 Jun 2030 UTC' })).toHaveCount(1);
});

test('removed visual diagnostics neither mount nor ask for evaluator data', async ({ page }) => {
	await servePipelines(page, root);
	const evaluatorRequests: string[] = [];
	page.on('request', (request) => {
		if (request.url().includes('/state/compact/summary-quality-evals/')) evaluatorRequests.push(new URL(request.url()).pathname.split('/summary-quality-evals/')[1]);
	});
	await page.goto('/console/');
	await hydrated(page);
	await settled(page);
	expect(evaluatorRequests).toEqual([]);
	await page.locator('#where-the-time-went').scrollIntoViewIfNeeded();
	await settled(page);
	for (const id of ['pipeline-funnel', 'downgrade-funnel', 'extraction', 'visual-written-types']) {
		await expect(page.locator(`[data-console-panel-id="${id}"]`)).toHaveCount(0);
		await expect(page.locator(`[id="${id}"], a[href$="#${id}"]`)).toHaveCount(0);
	}
	await expect(page.getByRole('heading', { name: 'Planned and successfully written visual types', exact: true })).toHaveCount(0);
	await expect(page.locator('[data-visual-attempt-view="written"]')).toHaveCount(0);
	for (const id of ['chart-drawing', 'visual-refusals']) {
		await expect(page.locator(`[data-console-panel-id="${id}"]`)).toHaveCount(1);
	}
	expect(evaluatorRequests.sort()).toEqual(['index/daily.json', 'index/monthly.json', 'index/yearly.json']);
});

test('article timing panels follow the newest item record despite lagging host/count evidence', async ({ page }) => {
	const older = dayBefore(THROUGH, 1);
	const state = await packedPipelines('ranking-endpoint', [
		{ covers: older, rows: [
			timedRow(older, { item_id: 'older-short', machine_shard: 0 }),
			timedRow(older, { item_id: 'older-long', machine_shard: 1, item_total_ms: 1600, stage_gap_ms: 850 })
		] },
		{ covers: THROUGH, rows: [
			timedRow(THROUGH, {
				item_id: 'latest-clock', machine_shard: 0, item_total_ms: 1600, stage_gap_ms: 850,
				queue_wait_ms: 500,
				item_started_at: `${THROUGH}T00:00:00Z`, item_ended_at: `${THROUGH}T00:00:02Z`
			}),
			timedRow(THROUGH, {
				item_id: 'latest-short', machine_shard: 1,
				item_started_at: `${THROUGH}T00:00:00Z`, item_ended_at: `${THROUGH}T00:00:01Z`
			})
		] }
	]);
	await buildRows(state, 'host-fingerprint', [{ covers: older, rows: [{ date: older, run_id: `${older}-1`, job: 'work', shard: 0 }] }]);
	await buildRows(state, 'run-shards', [{ covers: older, rows: [{ date: older, run_id: `${older}-1`, shards: 2 }] }]);
	await servePipelines(page, state);
	await serveToPage(page.context(), state, 'host-fingerprint');
	await serveToPage(page.context(), state, 'run-shards');
	await page.goto('/console/');
	await hydrated(page);
	await settled(page);
	await page.locator('#where-the-time-went').scrollIntoViewIfNeeded();
	await settled(page);
	await expect(page.locator('[data-run-timeline]')).toHaveAttribute('data-run-timeline', `${THROUGH}-1`);
	await expect(page.locator('[data-timeline-coverage]')).toContainText('2 shards with article records.');
	const ranking = page.locator('[data-console-panel-id="slowest-articles"]');
	await expect(ranking).toHaveCount(1);
	await expect(ranking.locator('[data-slowest-run]')).toHaveAttribute('data-slowest-run', `${THROUGH}-1`);
	await expect(ranking.locator('[data-coverage-exception]')).toHaveCount(0);
	await expect(page.locator(`[data-source-kind="staged"][data-range-to="${THROUGH}"]`).first()).toBeAttached();
	await expect(page.locator('[data-console-panel-id="stage-timings"] [data-coverage-exception]')).toHaveCount(0);
	await expect(page.locator('[data-console-panel-id="tail-trend"] [data-coverage-exception]')).toHaveCount(0);
	await expect(ranking.locator('[data-ranked-row]').first()).toContainText('latest-clock');
	await expect(ranking.locator('[data-ranked-row]').first()).toContainText('parked wait 0.5 s; recorded elapsed 2 s');
	await expect(ranking.locator('[data-ranked-row]')).toHaveCount(1);
	await expect(ranking.locator('.ranked-rule')).toHaveAttribute('aria-label', 'Run median: 1.2');
	await expect(ranking).toContainText('Run median: 1.2 s of item work.');
	await expect(ranking).toContainText('Showing 1 of 1 articles above the median, from 2 measured articles.');
	await expect(ranking).not.toContainText('latest-short');
	await expect(ranking).not.toContainText('older-long');
});

test('integrated actual canary smoke: narrow viewport, with cross-page navigation', async ({ page }) => {
	const errors: string[] = [];
	const missing: string[] = [];
	page.on('pageerror', (error) => errors.push(String(error)));
	page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
	page.on('response', (response) => { if (response.status() === 404) missing.push(response.url()); });
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.addInitScript(() => {
		Object.defineProperty(globalThis, '__ARCHIVE_BASE_URL__', { value: '' });
		localStorage.setItem('idhazh:console-window', '30');
	});
	await page.goto('/console/');
	await hydrated(page);
	await settled(page);
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-days', String(defaultDays()));
	const panelCount = routeConsoles().pipelines.panel_groups.reduce((total, group) => total + group.panels.length, 0);
	await expect(page.locator('[data-console-panel]')).toHaveCount(panelCount);
	await expect(page.locator('[data-console-panels="pipelines"]')).toHaveAttribute('data-route-state', 'ok');
	await expect(page.locator('[data-console-panels="pipelines"]')).not.toContainText('NaN');
	await expect(page.locator('[data-contract-blocked]')).toHaveCount(0);
	await expect(page.locator('[data-console-band], [data-console-route-issue], [data-console-carry]')).toHaveCount(0);
	await expect(page.locator('[data-console-data-dates]')).not.toHaveAttribute('open', '');
	const rail = page.locator('[data-console-rail]');
	expect((await rail.boundingBox())?.x).toBe(0);
	const articles = page.locator('[data-published-measure="articles"]');
	const expandedWidth = (await articles.boundingBox())!.width;
	await page.getByRole('button', { name: 'Collapse navigation rail' }).click();
	await rail.evaluate((node) => Promise.allSettled(node.parentElement!.getAnimations().map((animation) => animation.finished)));
	await expect.poll(() => articles.evaluate((node) => {
		const width = node.getBoundingClientRect().width;
		return Math.abs(width - Number(node.getAttribute('width'))) < 1 ? width : 0;
	})).toBeGreaterThan(expandedWidth);

	const publishing = page.locator('[data-chart="published-counts"]');
	const pins = publishing.locator('[data-chart-selection-cap]');
	const visuals = page.locator('[data-published-measure="visuals"]');
	const articleReadout = page.locator('[data-readout="published-articles"] [data-readout-day]');
	const first = (await articles.locator('[data-published-bar]').first().getAttribute('data-published-bar'))!;
	await expect(pins).toHaveCount(0);
	await articles.press('Home');
	await articles.press('Enter');
	await expect(pins).toHaveCount(2);
	await expect(page.locator('[data-readout="published-visuals"] [data-readout-day]')).toHaveText(shortDate(first));
	const capPosition = (await articles.locator('[data-chart-selection-cap]').getAttribute('transform'))!;
	await visuals.locator('[data-published-bar]').last().hover();
	await expect(articleReadout).not.toHaveText(shortDate(first));
	await expect(articles.locator('[data-chart-selection-cap]')).toHaveAttribute('transform', capPosition);
	await expect(articles.locator('[data-chart-crosshair]')).toHaveCount(1);
	await articles.press('Escape');
	await expect(pins).toHaveCount(0);

	const health = page.locator('[data-run-health-figures]');
	const publishedBar = health.locator('[data-run-bar="published"]').first();
	await expect(publishedBar).toHaveAttribute('fill', 'var(--chart-run-published)');
	const publishedPaint = await publishedBar.evaluate((bar) => getComputedStyle(bar).fill);
	for (const measure of ['articles', 'visuals']) {
		await expect(page.locator(`[data-published-measure="${measure}"] [data-published-bar]`).last())
			.toHaveCSS('fill', publishedPaint);
	}
	await expect(health.locator('[data-readout-row="Published"] .readout-swatch'))
		.toHaveCSS('background-color', publishedPaint);
	const totals = await page.locator('[data-published-total]').evaluateAll((nodes) =>
		nodes.map((node) => Number(node.getAttribute('data-published-total'))));
	for (const width of [1440, 390]) {
		await page.setViewportSize({ width, height: 900 });
		const cards = await page.locator('#at-a-glance [data-kpi]').evaluateAll((nodes) =>
			nodes.map((node) => ({ ...node.getBoundingClientRect().toJSON(), name: node.getAttribute('data-kpi') })));
		expect(cards.map(({ name }) => name)).toEqual(['Articles published', 'Visuals published']);
		expect(cards[0].width).toBeCloseTo(cards[1].width, 0);
		if (width === 1440) expect(cards[0].top).toBeCloseTo(cards[1].top, 0);
		else expect(cards[0].bottom).toBeLessThan(cards[1].top);
		await expect.poll(async () => page.locator('[data-published-measure="articles"]').evaluate((node) =>
			Math.abs(Number(node.getAttribute('width')) - node.getBoundingClientRect().width) < 1)).toBe(true);
		const axes = await page.locator('[data-chart="published-counts"]').evaluateAll((nodes) => nodes.map((node) => {
			const svg = node.getBoundingClientRect();
			const bars = [...node.querySelectorAll('rect')];
			const labels = [...node.querySelectorAll('[data-day-axis]')];
			return {
				dates: labels.map((label) => label.getAttribute('data-day-axis')),
				ends: [bars[0], bars.at(-1)!].map((bar) => bar.getAttribute('data-published-bar')),
				aligned: labels.every((label) => {
					const bar = bars.find((bar) => bar.getAttribute('data-published-bar') === label.getAttribute('data-day-axis'))!;
					return Math.abs(Number(label.getAttribute('x')) -
						(Number(bar.getAttribute('x')) + Number(bar.getAttribute('width')) / 2)) < 0.001;
				}),
				fitted: labels.every((label, index) => {
					const box = label.getBoundingClientRect();
					return box.left >= svg.left && box.right <= svg.right && box.bottom <= svg.bottom &&
						(index === 0 || box.left > labels[index - 1].getBoundingClientRect().right);
				}),
				sum: bars.reduce((sum, bar) => sum + Number(bar.getAttribute('data-published')), 0),
				total: Number(node.getAttribute('data-published-total'))
			};
		}));
		for (const axis of axes) {
			expect(axis.dates.length).toBeGreaterThan(1);
			expect([axis.dates[0], axis.dates.at(-1)]).toEqual(axis.ends);
			expect(axis.aligned).toBe(true);
			expect(axis.fitted).toBe(true);
			expect(axis.sum).toBe(axis.total);
		}
	}
	for (const [index, measure] of ['articles', 'visuals'].entries()) {
		const plot = page.locator(`[data-published-measure="${measure}"]`);
		const strip = page.locator(`[data-readout="published-${measure}"]`);
		await expect(page.locator(`[data-kpi="${measure === 'articles' ? 'Articles' : 'Visuals'} published"] [data-kpi-note]`)).toHaveCount(0);
		await plot.press('Home');
		await expect(strip.locator('[data-readout-day]')).toHaveText(shortDate((await plot.locator('rect').first().getAttribute('data-published-bar'))!));
		await expect(strip.locator('.readout-value')).toHaveText('0');
		await plot.press('End');
		await expect(strip.locator('.readout-value')).toHaveText(String(totals[index]));
		const newest = await plot.locator('rect').last().boundingBox();
		if (!newest) throw new Error('The measured published-day bar must be visible.');
		await page.mouse.move(newest.x + newest.width / 2, newest.y + newest.height / 2);
		await expect(page.locator(`[data-chart-tooltip="published-${measure}"] dd`)).toHaveText(String(totals[index]));
	}
	await setWindow(page, 1);
	await settled(page);
	for (const measure of ['articles', 'visuals']) {
		const plot = page.locator(`[data-published-measure="${measure}"]`);
		const date = await plot.locator('rect').getAttribute('data-published-bar');
		await expect(plot.locator('[data-day-axis]')).toHaveCount(1);
		await expect(plot.locator('[data-day-axis]')).toHaveAttribute('data-day-axis', date!);
		await expect(plot.locator('[data-day-axis]')).toHaveText(shortDate(date!));
	}
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
	expect(overflow, 'the route overflows its real viewport').toBe(false);
	const mobileChrome = await page.evaluate(() => {
		const content = document.querySelector('.console-route-content')!.getBoundingClientRect();
		const completeness = document.querySelector('[data-console-completeness]');
		const bannerHeight = completeness
			? completeness.getBoundingClientRect().height + parseFloat(getComputedStyle(completeness).marginBottom)
			: 0;
		return Math.round(content.top + window.scrollY - bannerHeight);
	});
	expect(mobileChrome, 'mobile Pipelines chrome above route content stays compact').toBeLessThanOrEqual(64);
	await page.locator('[data-mobile-route-trigger]').click();
	await expect(page.locator('[data-console-route-sheet]')).toBeVisible();
	await page.locator('[data-console-tab="model"]').click();
	await expect(page.locator('[data-console-route="model"]')).toBeVisible();
	await expect(page.locator('[data-console-window-line]')).toHaveText('1 day (UTC)');
	await expect(page.locator('[data-console-band], [data-console-route-issue], [data-console-carry]')).toHaveCount(0);
	await page.goBack();
	await settled(page);
	await expect(page.locator('[data-console-panels="pipelines"]')).toBeVisible();
	await page.reload();
	await hydrated(page);
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-days', String(defaultDays()));
	await page.setViewportSize({ width: 1440, height: 900 });
	await expect(rail).toHaveAttribute('data-rail-collapsed', 'true');
	expect(errors).toEqual([]);
	expect(missing).toEqual([]);
});

test.describe('touch publication readings', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
	test('a tap on an older day keeps its standing reading without a hover overlay', async ({ page }) => {
		await page.goto('/console/');
		const card = page.locator('[data-kpi="Articles published"]');
		const plot = card.locator('[data-published-measure="articles"]');
		const strip = card.locator('[data-readout="published-articles"]');
		const newest = await strip.locator('[data-readout-day]').textContent();
		const first = await plot.locator('rect').first().getAttribute('data-published-bar');
		expect(first).not.toBeNull();
		expect(shortDate(first!)).not.toBe(newest);
		await plot.tap({ position: { x: 2, y: 10 } });
		await expect(strip.locator('[data-readout-day]')).toHaveText(shortDate(first!));
		await expect(strip).toHaveAttribute('data-readout-selected', '');
		await expect(page.locator('[data-chart-tooltip]')).toHaveCount(0);
		await expect(page.getByText('Tap a day to read its count.')).toBeVisible();
	});
});

test.describe('queue wait history', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

	test('a run column opens the recorded shards, including the longest wait with no shard', async ({ page }) => {
		const earlier = dayBefore(THROUGH, 1);
		const gap = `${THROUGH}-9`;
		const latest = `${THROUGH}-10`;
		const root = await packedPipelines('queue-wait', [
			{ covers: earlier, rows: [
				nativeRow(earlier, { item_id: 'earlier', queue_wait_ms: 90_000 }),
				nativeRow(earlier, { run_id: `${earlier}-2`, item_id: 'second', queue_wait_ms: 120_000 })
			] },
			{ covers: THROUGH, rows: [
				nativeRow(THROUGH, { run_id: gap, item_id: 'missing-run-wait' }),
				nativeRow(THROUGH, { run_id: latest, item_id: 'zero', machine_shard: 7, queue_wait_ms: 0 }),
				nativeRow(THROUGH, { run_id: latest, item_id: 'medium', machine_shard: 7, queue_wait_ms: 4000 }),
				nativeRow(THROUGH, { run_id: latest, item_id: 'missing', machine_shard: 7 }),
				nativeRow(THROUGH, { run_id: latest, item_id: 'failed', machine_shard: 21, queue_wait_ms: 2000,
					stage: 'publish', outcome: 'failed', code: 'timeout' }),
				nativeRow(THROUGH, { run_id: latest, item_id: 'unassigned-longest', queue_wait_ms: 300_000 })
			] }
		]);
		await servePipelines(page, root);
		await page.goto('/console/');
		await hydrated(page);
		await setWindow(page, 7);
		await settled(page);
		const panel = page.locator('[data-console-panel-id="queue-wait"]');
		await panel.scrollIntoViewIfNeeded();
		const plot = panel.locator('[data-chart-name="queue-wait"]');
		const readout = panel.locator('[data-readout="queue-wait"]');
		const inspector = panel.locator('[data-queue-wait-run]');
		await expect(panel.locator('[data-readout-columns]')).toHaveAttribute('data-readout-columns', '4');
		const traces = plot.locator('[data-run-trace]');
		await expect(traces).toHaveCount(3);
		for (const path of await traces.evaluateAll((lines) => lines.map((line) => line.getAttribute('d') ?? ''))) {
			// Only the two adjacent measured runs connect. Neither edge of the gap does.
			expect(path.match(/[LC]/g)).toHaveLength(1);
		}
		await expect(plot.locator('[data-trend-dot]')).toHaveCount(3);
		await expect(plot.locator(`[data-run-marker][data-run-id="${latest}"]`)).toHaveCount(3);
		await expect(plot.locator('[data-trend-active]')).toHaveCount(0);
		const box = await plot.boundingBox();
		const lastColumn = { x: box!.width - 2, y: 10 };
		await plot.hover({ position: lastColumn });
		await expect(plot.locator('[data-trend-active]')).toHaveCount(3);
		await expect(readout.locator('[data-readout-row^="Longest recorded wait"]')).toContainText('300 s');
		await page.mouse.move(1, 1);
		await expect(plot.locator('[data-trend-active]')).toHaveCount(0);
		await plot.press('Home');
		await expect(inspector).toHaveAttribute('data-queue-wait-run', `${earlier}-1`);
		await expect(plot.locator('[data-trend-active]')).toHaveCount(3);
		await expect(plot.locator('[data-trend-outline]')).toHaveCount(1);
		const tied = await plot.locator('[data-trend-active]').evaluateAll((dots) => dots.map((dot) =>
			[dot.getAttribute('cx'), dot.getAttribute('cy'), getComputedStyle(dot).r]));
		expect(new Set(tied.map(([x, y]) => `${x},${y}`)).size).toBe(1);
		expect(new Set(tied.map(([, , r]) => r)).size).toBe(3);
		await plot.press('ArrowRight');
		await plot.press('ArrowRight');
		await expect(inspector).toHaveAttribute('data-queue-wait-run', gap);
		await expect(readout).toContainText('No waits measured in this run.');
		await expect(readout.locator('[data-readout-row="Wait coverage"]')).toContainText('0 of 1 articles measured');
		await expect(plot.locator(`[data-run-marker][data-run-id="${gap}"]`)).toHaveCount(0);
		await expect(plot.locator('[data-chart-crosshair]')).toHaveCount(1);
		await expect(plot.locator('[data-trend-active]')).toHaveCount(0);

		await plot.tap({ position: lastColumn });
		await expect(inspector).toHaveAttribute('data-queue-wait-run', latest);
		await expect(plot.locator('[data-trend-active]')).toHaveCount(3);
		await expect(page.locator('[data-chart-tooltip]')).toHaveCount(0);
		await expect(readout.locator('[data-readout-row="Wait coverage"]')).toContainText('4 of 5 articles measured');
		await expect(readout.locator('[data-readout-row^="Median"]')).toContainText('3 s');
		await expect(readout.locator('[data-readout-row^="95th percentile"]')).toContainText('255.6 s');
		await expect(readout.locator('[data-readout-row^="Longest recorded wait"]')).toContainText('300 s');
		const visible = panel.locator('details[open] [data-queue-wait-article]');
		await panel.getByText('No worker shard recorded', { exact: true }).tap();
		await expect(visible).toHaveText([/unassigned-longest.*300 s Run longest/s]);
		await panel.locator('summary').filter({ hasText: 'Shard 7' }).press('Enter');
		await expect(visible).toHaveText([/medium.*4 s/s, /zero.*0 s/s, /missing.*Not measured/s]);
		await setWindow(page, 1);
		await settled(page);
		await expect(panel.locator('[data-readout-columns]')).toHaveAttribute('data-readout-columns', '2');
		await expect(inspector).toHaveCount(0);
	});
});
