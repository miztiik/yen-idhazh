/** Native route integration complements deterministic window arithmetic. */
import { expect, test } from './support/door-page';
import { serverCompiler } from './support/server-render';
import { resolve } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { render } from 'svelte/server';
import { daysInWindow, windowOfDays } from '../src/lib/charts/viewport';
import { readoutOf } from '../src/lib/charts/readout';
import { nativeFailureMix } from '../src/lib/console/pipelines/failure-mix';
import { nativeTimeSplit, timeSplitReadout } from '../src/lib/console/pipelines/item-time-split';
import { telemetryRow } from './support/telemetry-row';
import { formatNumber, numberFormat } from './support/number-format';
import { consoleConfig } from '../src/lib/server/config';
import { shortDate } from '../src/lib/format';
import { ITEM_HEALTH_COLUMNS, SCORE_COLUMNS } from '../src/lib/server/ledger-rows';
import { hydrated, setWindow, routeHref } from './support/console-window/controls';
import { THROUGH, FIRST, dayBefore, nativeRow, timedRow, packedPipelines, servePipelines, settled } from './support/pipelines-ledgers';
import { decodeQuestion } from '../src/lib/console/explorer/address';

const cases = [
	{ state: 'two items failed and one was timed', timed: 1, failures: 2 },
	{ state: 'three items were timed and none failed', timed: 3, failures: 0 },
	{ state: 'one item failed and two had no end-to-end clock', timed: 0, failures: 1 },
	{ state: 'no item was planned', timed: 0, failures: 0 }
] as const;
const roots = new Map<string, string>();
test.beforeAll(async () => {
	for (const one of cases) {
		const measuredFrom = dayBefore(THROUGH, 14);
		const days = daysInWindow({ start: FIRST, end: THROUGH }).map((date) => {
			const rows = date < measuredFrom || one.state === 'no item was planned' ? [] : Array.from({ length: 3 }, (_, index) =>
				index < one.timed ? timedRow(date, { item_id: `${date}-${index}` }) :
				nativeRow(date, { item_id: `${date}-${index}`, ...(index < one.timed + one.failures
					? { stage: index % 2 === 0 ? 'extract' : 'fetch', outcome: 'failed', code: 'timeout' }
					: { fetch_ms: 100 }) }));
			return { covers: date, rows };
		});
		roots.set(one.state, await packedPipelines(`window-${one.timed}-${one.failures}`, days,
			days.map(({ covers }) => ({ covers, rows: covers < measuredFrom ? [] :
				[{ date: covers, url_key: 'checked', extraction_suspect: false }] }))));
	}
});

for (const one of cases) {
	test(`THE ORACLE: at 1 day and at 7, each panel draws the window's days when ${one.state}`, async ({ page }) => {
		await servePipelines(page, roots.get(one.state)!);
		await page.goto(routeHref('pipelines'));
		await hydrated(page);
		await page.locator('#where-the-time-went').scrollIntoViewIfNeeded();
		await setWindow(page, 90);
		await settled(page);
		await expect(page.locator('[data-source-kind="staged"]').filter({ hasText: '18 Mar 2030 - 15 Jun 2030 UTC' })).toHaveCount(1);
		for (const preset of [1, 7]) {
			await setWindow(page, preset);
			await settled(page);
			for (const name of ['failure-mix', 'item-time-split']) {
				const section = page.locator(`[data-windowed="${name}"]`);
				await expect(section).toHaveAttribute('data-window-days', String(preset));
				if (one.state === 'no item was planned') {
					await expect(section.locator(`[data-reserved="${name}"]`)).toHaveAttribute('data-panel-state', 'quiet');
					await expect(section.locator('[data-chart-type="dateSeries"]')).toHaveCount(0);
				} else if (name === 'item-time-split' && one.timed === 0) {
					await expect(section.locator('[data-duration-cohort]')).toContainText(`0 of ${3 * preset} recorded item clocks used.`);
					await expect(section).toContainText('No complete work clock, parked wait or elapsed time was measured.');
					await expect(section.locator('[data-chart-type="dateSeries"]')).toHaveCount(0);
				} else {
					await expect(section.locator('.date-series-plot')).toHaveAttribute('data-readout-columns', String(preset));
					const heading = section.locator(`[data-readout="${name}"] [data-readout-day]`);
					if (preset === 1) await expect(heading).not.toContainText('newest');
					else await expect(heading).toContainText(', the newest day');
					if (name === 'failure-mix') {
						await expect(section).toContainText(`${formatNumber(one.failures / 3 * 100, { si: false })}% of recorded rows failed.`);
						if (one.failures === 0) await expect(section.locator('[data-nothing-fired]')).toBeVisible();
					} else {
						await expect(section.locator('[data-duration-cohort]')).toContainText(`${one.timed * preset} of ${3 * preset}`);
						await expect(section.locator('[data-stack-work]')).toHaveCount(preset);
						await expect(section.locator('[data-readout="item-time-split"]')).toContainText('0.8 s');
					}
				}
			}
		}
	});
}

test('the timing key follows the painted marks, not the unplotted call details', async ({ page }, info) => {
	const incomplete = dayBefore(THROUGH, 1);
	const root = await packedPipelines(info.outputPath('timing-key'), [
		{ covers: incomplete, rows: [nativeRow(incomplete)] },
		{ covers: THROUGH, rows: [
			timedRow(THROUGH, { item_id: 'gap', analyze_ms: 40, item_total_ms: 840, queue_wait_ms: 0 }),
			timedRow(THROUGH, { item_id: 'overlap', item_total_ms: 700, stage_gap_ms: -50,
				item_started_at: `${THROUGH}T00:00:00Z`, item_ended_at: `${THROUGH}T00:00:03Z` }),
			nativeRow(THROUGH, { item_id: 'missing', queue_wait_ms: 2600 }),
			timedRow(THROUGH, { item_id: 'invalid', fetch_ms: -100 }),
			timedRow(THROUGH, { item_id: 'inconsistent', item_total_ms: 801 })
		].map((row) => ({ analyze_ms: null, ...row, visual_plan_ms_is_estimate: null })) }
	]);
	await servePipelines(page, root);
	await page.goto(routeHref('pipelines'));
	await hydrated(page);
	await setWindow(page, 7);
	await settled(page);
	const section = page.locator('[data-windowed="item-time-split"]');
	await section.scrollIntoViewIfNeeded();
	const plot = section.locator('[data-chart-name="item-time-split"]');
	const readout = section.locator('[data-readout="item-time-split"]');
	await expect(readout.locator('[data-readout-row="Work"]')).toContainText('0.77 s');
	await expect(readout.locator('[data-readout-row="Parked wait"]')).toContainText('1.3 s (2 of 5)');
	await expect(readout.locator('[data-readout-row="Recorded elapsed"]')).toContainText('3 s (1 of 5)');
	await expect(plot.locator(`[data-series-bar][data-series-day="${THROUGH}"]`)).toHaveCount(6);
	await expect(plot.locator('[data-stack-overlap]')).toHaveCount(1);
	const waitDot = plot.locator('[data-series-point="Parked wait"]');
	const elapsedDot = plot.locator('[data-series-point="Recorded elapsed"]');
	await expect(waitDot).toHaveCount(1);
	await expect(elapsedDot).toHaveCount(1);
	const comparePaint = () => section.locator('[data-series-bar], [data-stack-work], [data-stack-overlap], [data-series-point]')
		.evaluateAll((marks) => marks.map((mark) => {
			const stage = mark.getAttribute('data-series-bar');
			const label = stage ?? mark.getAttribute('data-series-point') ?? (mark.hasAttribute('data-stack-work') ? 'Work' : 'Overlap');
			const filled = stage !== null || label === 'Parked wait';
			const paint = getComputedStyle(mark)[filled ? 'fill' : 'stroke'];
			const swatch = mark.closest('[data-windowed]')?.querySelector(`[data-readout-row="${label}"] .readout-swatch`);
			return { label, paint, swatch: swatch ? getComputedStyle(swatch)[label === 'Recorded elapsed' ? 'borderTopColor' : 'backgroundColor'] : null };
		}));
	const theme = page.locator('html');
	const first = await theme.getAttribute('data-theme');
	const initial = await comparePaint();
	await page.locator('[data-console-topbar] [data-theme-toggle]').click();
	await expect(theme).toHaveAttribute('data-theme', first === 'light' ? 'dark' : 'light');
	const switched = await comparePaint();
	for (const marks of [initial, switched]) {
		for (const { label, paint, swatch } of marks) {
			expect(paint, label).not.toMatch(/^(none|transparent|rgba\(0, 0, 0, 0\))$/);
			expect(swatch, label).toBe(paint);
		}
	}
	expect(switched).not.toEqual(initial);
	await expect(readout.locator('[data-readout-row="Visual planning (attribution not recorded) (detail, not added)"]')).toContainText('0.06 s');
	await expect(readout.locator('[data-readout-row*="detail, not added"] .readout-swatch, [data-readout-row="Complete clocks"] .readout-swatch')).toHaveCount(0);

	const details = section.locator('[data-time-split-readings]');
	await details.locator('summary').click();
	await expect(details).toContainText('Historical planning estimates describe time within the summary call.');
	await expect(details).toContainText('2 of 5 used; 1 missing, 1 invalid, 1 inconsistent; 1 with overlap.');
	await expect(details.getByText('0.06 s (2 of 2 timed)')).toBeVisible();
	await waitDot.hover();
	await expect(plot.locator('[data-trend-active]')).toHaveCount(2);
	await expect(plot.locator('[data-trend-outline]')).toHaveCount(2);
	const x = await waitDot.getAttribute('cx');
	await expect(plot.locator('[data-chart-crosshair]')).toHaveAttribute('x1', x!);
	await plot.press('ArrowLeft');
	await expect(readout.locator('[data-readout-day]')).toHaveText(shortDate(incomplete));
	await expect(readout.locator('[data-readout-row="Fetch"]')).toContainText('Not measured for the complete cohort');
	await expect(readout.locator('[data-readout-row="Parked wait"]')).toContainText('Not measured (0 of 1)');
	await expect(readout.locator('[data-readout-row="Recorded elapsed"]')).toContainText('Not measured (0 of 1)');
	await expect(plot.locator(`[data-series-day="${incomplete}"]`)).toHaveCount(0);
	await expect(plot.locator('[data-trend-outline]')).toHaveCount(0);
});

test('panel actions disclose the settled SQL and isolate failed or overtaken refreshes', async ({ page }, info) => {
	const newest = new Date(Date.now()).toISOString().slice(0, 10);
	const earlier = dayBefore(newest, 1);
	const root = await packedPipelines(info.outputPath('panel-refresh'), [
		{ covers: earlier, rows: [timedRow(earlier)] },
		{ covers: newest, rows: [timedRow(newest), nativeRow(newest, { stage: 'fetch', outcome: 'failed', item_id: 'failed' })] }
	]);
	const path = resolve(root, 'compact', 'item-health', 'index', 'daily.json');
	const valid = readFileSync(path);
	const daily = /\/state\/compact\/item-health\/index\/daily\.json$/;
	let indexRequests = 0;
	page.on('request', (request) => {
		if (daily.test(new URL(request.url()).pathname)) indexRequests++;
	});
	await servePipelines(page, root);
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
	await page.goto(routeHref('pipelines'));
	await hydrated(page);
	await setWindow(page, 7);
	await page.locator('#where-the-time-went').scrollIntoViewIfNeeded();
	await settled(page);

	const panel = page.locator('[data-console-panel-id="item-time-split"]');
	const sibling = page.locator('[data-console-panel-id="failure-mix"]');
	const chart = panel.locator('.date-series-plot');
	const siblingChart = sibling.locator('.date-series-plot');
	const refresh = panel.getByRole('button', { name: 'Refresh', exact: true });
	const status = panel.locator('[data-panel-refresh-status]');
	await expect(chart).toHaveAttribute('data-readout-columns', '2');
	await expect(siblingChart).toHaveAttribute('data-readout-columns', '2');

	const requestsBeforeDisclosure = indexRequests;
	const query = panel.getByRole('button', { name: 'DuckDB Query', exact: true });
	await query.hover();
	await expect(query).toHaveAttribute('aria-expanded', 'false');
	await query.press('Enter');
	const disclosure = panel.locator('[data-panel-query-popover]');
	await expect(disclosure).toBeVisible();
	const sql = await disclosure.locator('pre code').innerText();
	const href = await disclosure.getByRole('link', { name: 'Open in Data Explorer' }).getAttribute('href');
	const address = new URL(href!, page.url()).searchParams;
	expect(sql).toContain('FROM "item-health"');
	expect(address.get('from')).toBe(earlier);
	expect(address.get('end')).toBe(newest);
	expect(await decodeQuestion(address.get('q')!)).toBe(sql);
	await disclosure.getByRole('button', { name: 'Copy SQL' }).click();
	await expect(disclosure.getByRole('status')).toHaveText('SQL copied.');
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(sql);
	expect(indexRequests).toBe(requestsBeforeDisclosure);
	await disclosure.getByRole('button', { name: 'Close query' }).click();
	await expect(query).toBeFocused();

	const panelHeight = (await panel.boundingBox())?.height;
	writeFileSync(path, 'not a compact index');
	await refresh.click();
	await expect(status).toHaveText('Could not refresh. Previous readings are unchanged.');
	await expect(chart).toHaveAttribute('data-readout-columns', '2');
	await expect(siblingChart).toHaveAttribute('data-readout-columns', '2');
	expect((await panel.boundingBox())?.height).toBe(panelHeight);
	expect(indexRequests).toBe(requestsBeforeDisclosure + 1);
	writeFileSync(path, valid);

	let release: () => void = () => {};
	const held = new Promise<void>((done) => { release = done; });
	let arrived: () => void = () => {};
	const requested = new Promise<void>((done) => { arrived = done; });
	// Not `times: 1`: an expiring last page route releases the held request before the context route answers.
	let holding = true;
	await page.route(daily, async (request) => {
		if (holding) {
			holding = false;
			arrived();
			await held;
		}
		await request.fallback();
	});
	try {
		await refresh.click();
		await requested;
		await expect(status).toHaveText('Refreshing...');
		await setWindow(page, 1);
	} finally {
		release();
	}
	await settled(page);
	await expect(chart).toHaveAttribute('data-readout-columns', '1');
	await expect(status).toBeEmpty();
	await refresh.click();
	await expect(status).toHaveText('Refreshed');
	await expect(siblingChart).toHaveAttribute('data-readout-columns', '1');
});

test('THE ORACLE: before a script reads the window, each panel holds its waiting box and says nothing of the window', async ({ page }) => {
	const document = await (await page.request.get(routeHref('pipelines'))).text();
	for (const name of ['failure-mix', 'item-time-split']) expect(document).toContain(`data-reserved="${name}"`);
	expect(document).not.toContain('data-nothing-fired');
	expect(document).not.toContain('data-duration-cohort');
});

const failedItem = (date: string) => telemetryRow({ date, stage: 'fetch', outcome: 'failed', code: 'timeout' });
const timedItem = (date: string) => telemetryRow({ date, fetch_ms: 100, extract_ms: 20, summarize_ms: 600,
	label_ms: 150, summary_ms: 430, visual_plan_ms: 60, faithfulness_ms: 30, item_total_ms: 800, stage_gap_ms: 50 });
test('a day with no row draws no column, and its strip says so, while a day that ran clean is a real zero', () => {
	const window = windowOfDays(THROUGH, 3, 'right');
	const rows = [failedItem('2030-06-13'), timedItem(THROUGH)];
	const calendar = daysInWindow(window);
	const nativeRows = rows.map((row) => ({ ...row }));
	const mix = nativeFailureMix(nativeRows, calendar);
	expect(mix.series.map((stage) => [stage.label, stage.points.map((point) => point.value)])).toEqual([
		['Fetch', [1, null, 0]], ['Extract', [0, null, 0]], ['Summarize', [0, null, 0]]
	]);
	expect(mix.recorded).toBe(2);
	expect(mix.failures).toBe(1);
	const split = nativeTimeSplit(nativeRows, calendar);
	const splitStrip = timeSplitReadout(split, numberFormat);
	expect(splitStrip.columns).toEqual(['2030-06-13', '2030-06-14', '2030-06-15']);
	expect(splitStrip.series.slice(0, 8).map((band) => band.values)).toEqual(
		['0.1 s', '0.02 s', '0 s', '0.6 s', '0.03 s', '0.05 s', '0.8 s', '0 s'].map((value) => [null, null, value]));
	expect(splitStrip.notMeasured).toBe('Not measured for the complete cohort');
	expect(split.series.map((stage) => stage.points.map((point) => point.value))).toEqual(
		[100, 20, 0, 600, 30, 50].map((value) => [null, null, value]));
});

test.describe('a strip keeps room only for what each entry prints', () => {
	let strip: (props: Record<string, unknown>) => string;
	test.beforeAll(async ({}, testInfo) => {
		const compiled = serverCompiler(resolve('test-results', 'strip-reserve', String(testInfo.workerIndex)));
		const module = await compiled('src/lib/components/ChartReadout.svelte', 'ChartReadout', []);
		const component = (await import(pathToFileURL(module).href)).default;
		strip = (props) => render(component, { props }).body;
	});
	test('a day nothing measured holds no room in the entries of a day that was', async ({ page }) => {
		const readout = readoutOf({
			type: 'dateSeries', columns: ['2030-06-13', '2030-06-14', THROUGH],
			series: [
				{ label: 'Fetch', swatch: '--chart-1', values: [null, null, 100], format: (ms) => `${(ms / 1000).toFixed(2)} s` },
				{ label: 'Extract', swatch: '--chart-2', values: [null, null, 20], format: (ms) => `${(ms / 1000).toFixed(2)} s` }
			], notMeasured: 'Not measured for the complete cohort', resting: 'newest'
		});
		await page.setContent(`<main>${strip({ readout, name: 'time-split', maxShare: 1 })}</main>`);
		const entries = await page.locator('[data-readout="time-split"] [data-readout-row]').evaluateAll((nodes) =>
			nodes.map((node) => [node.getAttribute('data-readout-row'), node.querySelector('.readout-value')?.getAttribute('style') ?? '']));
		expect(entries).toEqual([
			['Fetch', '--readout-reserve: 6ch'], ['Extract', '--readout-reserve: 6ch']
		]);
	});
});

test('a rule stated over 14 days prints no median in a 7-day window', async ({ page }) => {
	await servePipelines(page, roots.get(cases[0].state)!);
	await page.goto(routeHref('pipelines'));
	await hydrated(page);
	const section = page.locator('[data-windowed="chart-drawing"]');
	await page.locator('#what-reached-the-digest').scrollIntoViewIfNeeded();
	await section.scrollIntoViewIfNeeded();
	await setWindow(page, 14);
	await expect(section.locator('[data-window-too-narrow="chart-drawing"]')).toHaveCount(0);
	await setWindow(page, 7);
	await expect(section.locator('[data-window-too-narrow="chart-drawing"]')).toHaveText('The rule reads 14 days. Widen the window to see it.');
	await expect(section.locator('[data-charts-verdict]')).toHaveCount(0);
});

test('denied local and session storage cannot stop native loads or window changes', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(String(error)));
	await servePipelines(page, roots.get(cases[0].state)!);
	await page.addInitScript(() => {
		for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, {
			configurable: true, get() { throw new DOMException('Storage denied', 'SecurityError'); }
		});
	});
	await page.goto('/console/');
	await hydrated(page);
	await settled(page);
	await setWindow(page, 7);
	await settled(page);
	await page.locator('#where-the-time-went').scrollIntoViewIfNeeded();
	await expect(page.locator('[data-duration-cohort]')).toContainText('7 of 21 recorded item clocks');
	await expect(page.locator('[data-console-panel="What one more article costs"]')).toBeVisible();
	expect(errors).toEqual([]);
});

test('lagging native endpoints do not move private published-day evidence', async ({ page }, info) => {
	const document = await (await page.request.get(routeHref('pipelines'))).text();
	const publishedDay = document.match(/data-glance[^>]*data-range-to="([^"]+)"/)?.[1];
	if (publishedDay === undefined) throw new Error('The prerendered route must name its published-day window.');
	const nativeThrough = dayBefore(publishedDay, 2);
	const scoreThrough = dayBefore(nativeThrough, 1);
	const nativeWeek = windowOfDays(nativeThrough, 7, 'right');
	const dates = Array.from({ length: 10 }, (_, at) => dayBefore(publishedDay, 9 - at));
	const item = Object.fromEntries(ITEM_HEALTH_COLUMNS.map((column) => [column, null]));
	const score = Object.fromEntries(SCORE_COLUMNS.map((column) => [column, null]));
	const root = await packedPipelines(info.outputPath('lagging-native'),
		dates.filter((date) => date <= nativeThrough).map((date) => ({
			covers: date, rows: Array.from({ length: date === nativeThrough ? consoleConfig().fleet_min_rows : 1 }, (_, index) => ({
				...item, ...timedRow(date, { item_id: `${date}-${index}`, element_class: 'chartable', elements_found: 2, span_integrity: true,
					time_source: 'feed', item_started_at: `${date}T12:00:00Z`,
					published_at: new Date(Date.parse(`${date}T12:00:00Z`) - (index + 1) * 3_600_000).toISOString() })
			}))
		})),
		dates.filter((date) => date <= scoreThrough).map((date) => ({
			covers: date, rows: [{ ...score, date, url_key: 'fixture-url', extraction_suspect: false }]
		})));
	await servePipelines(page, root);
	await page.goto(routeHref('pipelines'));
	await hydrated(page);
	await setWindow(page, 7);
	await settled(page);
	await expect(page.locator('[data-glance]')).toHaveAttribute('data-range-to', publishedDay);
	await expect(page.locator('[data-console-standing]')).toHaveText('');
	await page.locator('[data-console-data-dates] > summary').click();
	const published = page.locator('[data-source-kind="build"]').filter({ hasText: 'Published-day records' }).last();
	const native = page.locator('[data-source-kind="staged"]').filter({ hasText: 'item-health' });
	await expect(native.filter({ hasText: `${shortDate(nativeWeek.start)} - ${shortDate(nativeThrough)} UTC` })).toHaveCount(1);
	await expect(published).toHaveAttribute('data-range-to', publishedDay);
	await expect(page.locator('[data-windowed="item-time-split"] [data-coverage-exception]')).toHaveCount(0);
	await page.locator('#where-the-time-went').scrollIntoViewIfNeeded();
	const writeCoverage = page.locator('[data-console-panel-id="write-cost"] [data-coverage-exception]');
	await expect(writeCoverage).toHaveCount(1);
	await expect(writeCoverage).toContainText('Older records only:');
	await expect(writeCoverage).toHaveAttribute('data-range-to', scoreThrough);
	await expect(page.locator(`[data-published-bar="${publishedDay}"]`).first()).toBeVisible();
	await page.locator('[data-console-panel-id="article-age"]').scrollIntoViewIfNeeded();
	const age = page.locator('[data-chart-name="article-age"]');
	await expect(age).toBeVisible();
	const clearance = await age.locator('text').filter({ hasText: /%$/ }).evaluateAll((labels) => labels.every((label) => {
		const svg = label.closest('svg')!.getBoundingClientRect();
		const text = label.getBoundingClientRect();
		return text.left >= svg.left && text.right <= svg.right;
	}));
	expect(clearance).toBe(true);
	const leading = await page.locator('[data-console-panel-id="article-age"] [data-lede]').evaluate((node) => {
		const style = getComputedStyle(node);
		return { font: parseFloat(style.fontSize), line: parseFloat(style.lineHeight) };
	});
	expect(leading.line).toBeGreaterThanOrEqual(leading.font);
	await age.press('End');
	await expect(page.locator('[data-readout="article-age"] [data-readout-row="share"]')).toHaveText('At or below100%');
	await expect(age.locator('rect').last()).toHaveAttribute('aria-label', /100% at or below$/);
	await setWindow(page, 1);
	await settled(page);
	await expect(published).toHaveAttribute('data-range-from', publishedDay);
	await expect(published).toHaveAttribute('data-range-to', publishedDay);
	await expect(native.and(page.locator(`[data-range-from="${nativeThrough}"][data-range-to="${nativeThrough}"]`))).toHaveCount(1);
	await expect(page.locator('[data-windowed="item-time-split"] [data-coverage-exception]')).toHaveCount(0);
	await expect(page.locator('[data-console-panel-id="article-age"] h2')).toHaveText('Article age at processing start');
	await page.locator('a[href*="/console/model/"]').first().click();
	await expect(page.locator('[data-console-panels="model"]')).not.toHaveAttribute('data-route-state', 'loading');
	await expect(published).toHaveAttribute('data-range-from', publishedDay);
	await expect(published).toHaveAttribute('data-range-to', publishedDay);
	await expect(native.and(page.locator(`[data-range-from="${scoreThrough}"][data-range-to="${scoreThrough}"]`))).toHaveCount(1);
	await expect(page.locator('[data-model-query="model-throughput"] [data-coverage-exception]')).toHaveCount(0);
	const itemCoverage = page.locator('[data-model-query="item-cost"] [data-coverage-exception]');
	await expect(itemCoverage).toHaveCount(1);
	await expect(itemCoverage).toHaveText(`Later records: ${shortDate(nativeThrough)} UTC.`);
	await expect(page.locator('[data-model-cards]')).toHaveAttribute('data-model-cards-from', publishedDay);
	await expect(page.locator('[data-model-cards]')).toHaveAttribute('data-model-cards-to', publishedDay);
});
