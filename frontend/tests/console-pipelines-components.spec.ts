/** Explicit chart contracts are checked on the real client components and keyboard readouts. */
import { test, expect } from './support/browser';
import { clientCode, drawClient } from './support/console-window/client-render';
import { numberFormat } from './support/number-format';
import { failureRuleRows } from '../src/lib/console/failure-rules';
import { chartTypeHistory } from '../src/lib/console/pipelines/chart-drawing';
import { DRAWABLE } from '../src/lib/payload/drawing';
import { visualAttemptDays } from '../src/lib/console/pipelines/visual-attempts';
import { chartConfig, consoleConfig, explorerConfig } from '../src/lib/server/config';

let code: string;
test.use({ hasTouch: true });
test.beforeAll(async () => {
	code = await clientCode([
		['FailureList', './src/lib/components/FailureList.svelte'],
		['RunHealthPanel', './src/routes/console/RunHealthPanel.svelte'],
		['StageTimings', './src/lib/components/StageTimings.svelte'],
		['TimeHistogram', './src/lib/components/TimeHistogram.svelte'],
		['DurationStack', './tests/fixtures/panels/DurationStack.svelte'],
		['KpiCard', './src/lib/components/KpiCard.svelte'],
		['VisualRefusals', './src/lib/console/pipelines/VisualRefusals.svelte'],
		['ChartDrawing', './src/lib/console/pipelines/ChartDrawing.svelte']
	]);
});

test('Run health keeps the same groups and daily reading on a phone', async ({ page }) => {
	const oldest = '2030-06-01';
	const newest = '2030-08-29';
	await page.setViewportSize({ width: 1440, height: 900 });
	await drawClient(page, code, 'RunHealthPanel', {
		yieldDays: [
			{ date: oldest, itemsPlanned: 7, itemsPublished: 5, itemsFailed: 1 },
			{ date: newest, itemsPlanned: 20, itemsPublished: 13, itemsFailed: 4 }
		],
		grid: [], window: { start: oldest, end: newest },
		floorPct: 70, width: 760, height: 220, tickDensity: 6, readoutMaxShare: 1
	});
	const chart = page.locator('svg[data-run-yield-chart]');
	const bars = chart.locator(`[data-run-bar-day="${newest}"]`);
	const reading = page.locator('[data-readout="run-health"]');
	const readBars = () => bars.evaluateAll((marks) => marks.map((mark) => mark.getAttribute('aria-label')));
	const readCounts = () => reading.locator('[data-readout-row]').evaluateAll((rows) => rows.map((row) => [
		row.getAttribute('data-readout-row'), row.querySelector('.readout-value')?.textContent
	]));
	const desktop = await readBars();
	expect(desktop).toEqual(['29 Aug 2030: 20 planned', '29 Aug 2030: 13 published', '29 Aug 2030: 4 failed']);
	const counts = await readCounts();
	await page.setViewportSize({ width: 390, height: 844 });
	const scroll = page.locator('[data-run-yield-scroll]');
	await expect(scroll).toBeVisible();
	await expect.poll(() => scroll.evaluate((node) => node.scrollWidth - node.clientWidth - node.scrollLeft)).toBeLessThan(1);
	expect(await readBars()).toEqual(desktop);
	expect(await readCounts()).toEqual(counts);
	const positions = await bars.evaluateAll((marks) => marks.map((mark) => ({
		x: Number(mark.getAttribute('x')), width: Number(mark.getAttribute('width'))
	})));
	for (let index = 0; index < positions.length; index++) {
		const { x, width } = positions[index];
		expect(width).toBeGreaterThanOrEqual(1);
		if (index > 0) expect(x).toBeCloseTo(positions[index - 1].x + positions[index - 1].width);
	}
	await chart.press('Home');
	await expect.poll(() => scroll.evaluate((node) => node.scrollLeft)).toBe(0);
	await expect(reading.locator('[data-readout-row="Planned"] .readout-value')).toHaveText('7');
	await chart.press('Escape');
	await expect.poll(() => scroll.evaluate((node) => node.scrollWidth - node.clientWidth - node.scrollLeft)).toBeLessThan(1);
	await expect(reading.locator('[data-readout-row="Failed"] .readout-value')).toHaveText('4');
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('the visual flow and dated bars retain exact counts, shares and missing days', async ({ page }, info) => {
	await page.setViewportSize({ width: 1200, height: 900 });
	const days = [{ date: '2030-06-01', reached: 100, asked: 70, drafted: 20, published: 10,
		items: 100, plannerMinutes: 10, minutesPerChart: 1 }];
	await drawClient(page, code, 'ChartDrawing', {
		days, flowDays: days, typeHistory: chartTypeHistory([
			{ date: '2030-06-01', proposed: { bar: 2, dot: 1, line: 40 }, saved: { bar: 1, line: 1 }, published: { bar: 1, dot: 3, line: 1 } },
			{ date: '2030-06-02', proposed: null, saved: null, published: { bar: 9 } },
			{ date: '2030-06-03', proposed: { bar: 1 }, saved: {}, published: null }
		], { start: '2030-06-01', end: '2030-06-03' }),
		windowDays: 3, knobs: consoleConfig(), chart: chartConfig(), seriesFloorShare: explorerConfig().series_floor_share
	});
	const stages = ['--chart-flow-reached', '--chart-flow-decisions', '--chart-flow-drafted', '--chart-published'];
	await expect(page.locator('[data-flow-shape="diagram"]')).toBeVisible();
	expect(await page.locator('[data-flow-shape="diagram"] rect').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('fill'))))
		.toEqual([...stages, ...stages.slice(0, -1)].map((token) => `var(${token})`));
	await expect(page.locator('[data-flow-shape="diagram"]')).toContainText('70 (70%)');
	await expect(page.locator('[data-flow-shares]')).toContainText('100 recorded items reached on 1 of 3');
	await page.locator('[data-flow-shape="diagram"]').press('End');
	await expect(page.locator('[data-readout="chart-drawing"]')).toContainText('10 of 100 reached (10%, rounded)');
	// Tap one line: the centre of the two-line label falls between the lines, on the bare chart.
	await page.locator('[data-flow-shape="diagram"] text').filter({ hasText: 'Drafts minus published' })
		.locator('tspan').first().tap();
	await expect(page.locator('[data-readout="chart-drawing"]')).toContainText('Drafts minus published');
	await expect(page.locator('[data-chart-tooltip]')).toHaveCount(0);
	await page.locator('[data-flow="chart"]').screenshot({ path: info.outputPath('visual-flow-wide.png') });
	expect(await page.locator('[data-chart-type-history]').evaluateAll((nodes) =>
		nodes.map((node) => node.getAttribute('data-chart-type-history'))))
		.toEqual([...DRAWABLE]);
	await expect(page.locator('[data-chart-type-hint]')).toHaveCount(1);
	await expect(page.locator('[data-chart-type-history] [data-readout-hint]')).toHaveCount(0);
	const dot = page.locator('[data-chart-type-history="dot"]');
	await expect(dot.locator('[data-chart-name="chart-types-dot"] [data-series-cap-break="2030-06-01"]')).toHaveCount(1);
	const scatter = page.locator('[data-chart-type-history="scatter"]');
	const scatterPlot = scatter.locator('[data-chart-name="chart-types-scatter"]');
	await expect(scatterPlot).toHaveCount(1);
	expect(await scatterPlot.locator('text:not([data-day-axis])').allTextContents()).toEqual(['0', '1']);
	await expect(scatterPlot.locator('[data-series-zero="2030-06-01"][data-series-zero-role="outline"]')).toHaveCount(2);
	await expect(scatterPlot.locator('[data-series-zero="2030-06-01"][data-readout-key="Published"]')).toHaveCount(1);
	await expect(scatterPlot.locator('[data-series-zero="2030-06-02"][data-series-zero-role="outline"]')).toHaveCount(0);
	await expect(scatterPlot.locator('[data-series-zero="2030-06-02"][data-readout-key="Published"]')).toHaveCount(1);
	const lineCard = page.locator('[data-chart-type-history="line"]');
	await expect(lineCard).toContainText('Different count scales keep the smaller series readable.');
	await expect(lineCard.locator('[data-chart-name="chart-types-line-proposed"] [data-series-bar="Proposed"][data-series-bar-style="outline"]'))
		.toHaveAttribute('stroke', 'var(--chart-type-proposed)');
	await expect(lineCard.locator('[data-chart-name="chart-types-line-published"] [data-series-bar="Published"]'))
		.toHaveAttribute('style', /fill:\s*var\(--chart-published\)/);
	await page.setViewportSize({ width: 390, height: 900 });
	await expect(page.locator('[data-flow-shape="stepped"]')).toBeVisible();
	expect(await page.locator('.stage-swatch').evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).style.background)))
		.toEqual(stages.flatMap((token) => token === '--chart-published' ? [token] : [token, token]).map((token) => `var(${token})`));
	await expect(page.locator('[data-flow-shape="stepped"]')).toContainText('Drafts minus published: 10 (10%)');
	const bar = page.locator('[data-chart-type-history="bar"]');
	const barPlot = bar.locator('[data-chart-name="chart-types-bar"]');
	await expect(barPlot).toHaveCount(1);
	await expect(bar).toContainText('3 recorded in 2 of 3 UTC days');
	await expect(barPlot.locator('[data-series-bar="Proposed"][data-series-bar-style="outline"][data-series-day="2030-06-01"]'))
		.toHaveAttribute('stroke', 'var(--chart-type-proposed)');
	await expect(barPlot.locator('[data-series-bar="Published"][data-series-day="2030-06-01"]'))
		.toHaveAttribute('style', /fill:\s*var\(--chart-published\)/);
	await expect(barPlot.locator('[data-readout-key="Proposed"][data-series-day="2030-06-02"]')).toHaveCount(0);
	await expect(barPlot.locator('[data-readout-key="Proposed"][data-series-zero="2030-06-02"]')).toHaveCount(0);
	const knownZero = dot.locator('[data-chart-name="chart-types-dot"] [data-series-zero="2030-06-02"][data-readout-key="Published"]');
	await expect(knownZero).toHaveAttribute('stroke', 'var(--chart-published)');
	expect(await knownZero.evaluate((line) => Number(line.getAttribute('x2')) > Number(line.getAttribute('x1')) &&
		Number(getComputedStyle(line).strokeWidth.replace('px', '')) > 0)).toBe(true);
	await barPlot.press('Home');
	await barPlot.press('ArrowRight');
	const strip = bar.locator('[data-readout="chart-types-bar"]');
	await expect(strip.locator('[data-readout-row="Proposed"] .readout-swatch.outline'))
		.toHaveAttribute('style', /border-color:\s*var\(--chart-type-proposed\)/);
	await expect(strip.locator('[data-readout-row="Saved by worker"] .readout-swatch')).toHaveCount(0);
	await expect(strip.locator('[data-readout-row="Published"] .readout-swatch:not(.outline)'))
		.toHaveAttribute('style', /background:\s*var\(--chart-published\)/);
	await expect(strip.locator('[data-readout-row="Proposed"]')).toContainText('Not available');
	await expect(strip.locator('[data-readout-row="Published"]')).toContainText('9');
	await barPlot.locator('[data-series-bar="Published"][data-series-day="2030-06-02"]').tap();
	await expect(strip.locator('[data-readout-day]')).toContainText('2 June 2030 UTC');
	await expect(page.locator('[data-chart-tooltip]')).toHaveCount(0);
	await bar.screenshot({ path: info.outputPath('chart-type-narrow.png') });
});

test.describe('daily refusal inspection', () => {
	test('a keyboard or tap reads exact daily counts, including a zero and an unknown day', async ({ page }) => {
		await drawClient(page, code, 'VisualRefusals', {
			days: visualAttemptDays([
				{ date: '2030-06-01', rejection_reason: 'enough_data', rendered_type: 'bar' },
				{ date: '2030-06-02' }, { date: '2030-06-04', rejection_reason: 'enough_data' }
			]),
			read: { state: 'read', first: '2030-06-01', through: '2030-06-04', lastRows: null, lostDays: [], setAside: {} },
			window: { start: '2030-06-01', end: '2030-06-04' }, knobs: consoleConfig(), chart: chartConfig()
		});
		const plot = page.locator('[data-refusal-reason="enough_data"] svg');
		const strip = page.locator('[data-readout="visual-refusals-0"]');
		await plot.press('Home');
		await expect(strip).toContainText('1 Jun 2030 UTC');
		await expect(strip.locator('[data-readout-row="Failed checks"]')).toContainText('1 attempt');
		await plot.press('ArrowRight');
		await expect(strip.locator('[data-readout-row="Failed checks"]')).toContainText('0 attempts');
		await plot.press('ArrowRight');
		await expect(strip).toContainText('3 Jun 2030 UTC');
		await expect(strip).toContainText('No visual attempt is recorded');
		const box = await plot.boundingBox();
		await plot.tap({ position: { x: box!.width - 2, y: 20 } });
		await expect(strip).toContainText('4 Jun 2030 UTC');
		await expect(strip.locator('[data-readout-row="Failed checks"]')).toContainText('1 attempt');
		await expect(strip.locator('[data-readout-row="Recorded attempts"]')).toContainText('1 attempt');
	});
});

test('every card names its rule and a caller may name its range', async ({ page }) => {
	const rule = { changes: [], note: 'No settings changed in this window.' };
	await drawClient(page, code, 'KpiCard', {
		label: 'Recorded articles', value: '8', rule
	});
	await expect(page.locator('[data-model-rule]')).toHaveCount(1);
	await expect(page.locator('[data-model-rule]')).toHaveAttribute('data-model-rule-name', 'kpi-Recorded articles');
	await drawClient(page, code, 'KpiCard', {
		label: 'Unchanged card', value: '8', rule
	});
	await expect(page.locator('[data-model-rule]')).toHaveAttribute('data-model-rule', 'yes');
	await expect(page.locator('[data-model-rule-empty]')).toHaveText('No settings changed in this window.');
	await drawClient(page, code, 'KpiCard', {
		label: 'Recorded articles', value: '8',
		rule,
		ruleName: 'maintainer-count', ruleRange: { from: '2030-06-01', to: '2030-06-02' }
	});
	await expect(page.locator('[data-model-rule]')).toHaveAttribute('data-model-rule-name', 'maintainer-count');
	await expect(page.locator('[data-model-rule]')).toHaveAttribute('data-model-rule-from', '2030-06-01');
	await expect(page.locator('[data-model-rule]')).toHaveAttribute('data-model-rule-to', '2030-06-02');
});

test('the stage choices change only the identity-free failure reasons', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await drawClient(page, code, 'FailureList', {
		ranking: failureRuleRows([
			{ date: '2026-09-01', stage: 'fetch', outcome: 'failed', code: 'blocked', failed_rule: 'Source permission' },
			{ date: '2026-09-02', stage: 'fetch', outcome: 'failed', code: 'network', failed_rule: null },
			{ date: '2026-09-02', stage: 'extract', outcome: 'failed', code: 'blank', failed_rule: 'Empty body' }
		]),
		window: { start: '2026-09-01', end: '2026-09-02' }, stages: { options: ['fetch', 'extract'], chosen: 'fetch' },
		max: 20, readoutMaxShare: 1
	});
	await expect(page.locator('[data-failed-rule-divisor]')).toContainText('2 recorded failures at fetch');
	await expect(page.locator('[data-failed-rule-unknown]')).toContainText('0 of 2');
	await expect(page.locator('[data-failure-ledger]')).toContainText('Error code: network');
	const extract = page.getByRole('radio', { name: 'extract', exact: true });
	const fetch = page.getByRole('radio', { name: 'fetch', exact: true });
	await page.locator('[data-failure-stages] [data-shape-option="extract"]').tap();
	await expect(extract).toBeChecked();
	await expect(page.locator('[data-shape-option="extract"]')).toHaveAttribute('style', /var\(--chart-failure-extract\)/);
	await expect(page.locator('[data-failed-rule-divisor]')).toContainText('1 recorded failure at extract');
	await expect(page.locator('[data-failure-ledger]')).toContainText('Empty body');
	await expect(page.locator('[data-failure-ledger]')).not.toContainText('Source permission');
	await expect(page.locator('[data-failure-item], [data-source-losses], [data-failure-rows]')).toHaveCount(0);
	await extract.press('ArrowLeft');
	await expect(fetch).toBeChecked();
	await expect(page.locator('[data-shape-option="fetch"]')).toHaveAttribute('style', /var\(--chart-failure-fetch\)/);
	await expect(page.locator('[data-failed-rule-divisor]')).toContainText('2 recorded failures at fetch');
	await fetch.press('ArrowRight');
	await page.locator('[data-failure-ranking]').focus();
	await page.keyboard.press('ArrowLeft');
	await expect(page.locator('[data-readout="failed-rule-trends"]')).toContainText('0 failures');
	expect(errors).toEqual([]);
});

test('timing-rule inspection keeps both events on a changed day', async ({ page }) => {
	await drawClient(page, code, 'StageTimings', {
		days: ['2026-09-01', '2026-09-02'].map((date) => ({
			date, items: 1, analyze: { ms: 20, timed: 1 }, summarize: { ms: 100, timed: 1 }
		})),
		span: { start: '2026-09-01', end: '2026-09-02' }, height: 220, width: 390,
		tickDensity: 6, readoutMaxShare: 1,
		rule: { changes: [
			{ date: '2026-09-02', kind: 'settings', words: 'The summary prompt changed.' },
			{ date: '2026-09-02', kind: 'checker', words: 'The score checker changed.' }
		], note: 'Compared with the preceding recorded settings.' }
	});
	await expect(page.locator('[data-readout="timings"]')).toContainText('The summary prompt changed.');
	await expect(page.locator('[data-readout="timings"]')).toContainText('The score checker changed.');
	await expect(page.locator('[data-model-rule-line]')).toHaveCount(1);
	await expect(page.locator('svg[data-chart="stage-timings"]')).toHaveAttribute('data-chart-name', 'timings');
	await page.locator('[data-timing="plot"]').focus();
	await page.keyboard.press('ArrowLeft');
	await expect(page.locator('[data-readout="timings"]')).not.toContainText('The summary prompt changed.');
	await page.keyboard.press('ArrowRight');
	await expect(page.locator('[data-readout="timings"]')).toContainText('The score checker changed.');
});

test('histogram bins select the cumulative endpoint without a dot at rest', async ({ page }) => {
	await drawClient(page, code, 'TimeHistogram', {
		times: { n: 2, median: 1000, p95: 4000, fastest: 500, slowest: 4000,
			bins: [{ from: 0, to: 1, n: 1, throughPct: 50 }, { from: 1, to: 4, n: 1, throughPct: 100 }] },
		name: 'reading', subject: 'Seconds to read a prompt', verb: 'read', noun: 'prompt', nouns: 'prompts',
		noRuleReason: 'This pooled window has no date axis.', width: 390, height: 220
	});
	const ink = 'var(--chart-measure)';
	await expect(page.locator('[data-hist-bin] rect').first()).toHaveAttribute('fill', ink);
	expect(await page.locator('[data-readout-row="Read in this band"] .readout-swatch').evaluate((node) => (node as HTMLElement).style.background)).toBe(ink);
	await expect(page.locator('[data-histogram="cumulative"]')).toHaveAttribute('stroke', 'var(--color-text)');
	const plot = page.locator('svg[data-chart="time-histogram"]');
	await expect(plot).toHaveAttribute('data-chart-name', 'reading');
	await expect(plot.locator('[data-trend-dot]')).toHaveCount(0);
	const secondBin = Number(await plot.locator('[data-hist-bin="1"] rect').getAttribute('x'));
	await plot.hover({ position: { x: secondBin + 10, y: 10 } });
	await expect(page.locator('[data-readout-day]')).toHaveText('1 to 4 seconds');
	await expect(page.locator('[data-readout-row="Done by then"]')).toContainText('100%');
	const dot = plot.locator('[data-trend-active]');
	await expect(dot).toHaveCount(1);
	await expect(plot.locator('[data-histogram="guide"]')).toHaveAttribute('x1', (await dot.getAttribute('cx'))!);
});

test('work markers stay inside a narrow frame and retain a zero beside an unknown day', async ({ page }) => {
	const width = 390;
	await page.setViewportSize({ width, height: 900 });
	await drawClient(page, code, 'DurationStack', { width: width - 24, number_format: numberFormat });
	await expect(page.locator('[data-stack-work]')).toHaveCount(2);
	await expect(page.locator('[data-model-rule-name="item-time"]')).toHaveAttribute('data-model-rule-from', '2026-09-01');
	await expect(page.locator('[data-model-rule-name="item-time"]')).toHaveAttribute('data-model-rule-to', '2026-09-03');
	await expect(page.locator('[data-stack-overlap]')).toHaveCount(1);
	await expect(page.locator('[data-stack-work="2026-09-02"]')).toHaveAttribute('data-work-value', '0');
	await expect(page.locator('[data-stack-work="2026-09-03"]')).toHaveCount(0);
	await expect(page.locator('[data-stack-reconciliation-key]')).toContainText('Solid crossbar: Work');
	await page.locator('[data-chart-name="item-time"]').focus();
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('ArrowLeft');
	await expect(page.locator('[data-readout-row="Work"]')).toContainText('5');
	await expect(page.locator('[data-readout-row="Overlap"]')).toContainText('3');
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
