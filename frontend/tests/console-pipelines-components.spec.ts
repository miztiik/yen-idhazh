/** Explicit chart contracts are checked on the real client components and keyboard readouts. */
import { test, expect } from './support/browser';
import { clientCode, drawClient } from './support/console-window/client-render';
import { numberFormat } from './support/number-format';
import { failureRuleRows } from '../src/lib/console/failure-rules';
import { SERIES_TOKENS } from '../src/lib/console/series-tokens';
import { chartTypeCounts } from '../src/lib/console/pipelines/chart-drawing';
import { visualAttemptDays } from '../src/lib/console/pipelines/visual-attempts';
import { chartConfig, consoleConfig } from '../src/lib/server/config';

let code: string;
test.beforeAll(async () => {
	code = await clientCode([
		['FailureList', './src/lib/components/FailureList.svelte'],
		['StageTimings', './src/lib/components/StageTimings.svelte'],
		['TimeHistogram', './src/lib/components/TimeHistogram.svelte'],
		['DurationStack', './tests/fixtures/panels/DurationStack.svelte'],
		['KpiCard', './src/lib/components/KpiCard.svelte'],
		['VisualRefusals', './src/lib/console/pipelines/VisualRefusals.svelte'],
		['ChartDrawing', './src/lib/console/pipelines/ChartDrawing.svelte']
	]);
});

test('the actual visual overview retains its stage colours in the diagram and narrow list', async ({ page }) => {
	await page.setViewportSize({ width: 1200, height: 900 });
	await drawClient(page, code, 'ChartDrawing', {
		days: [{ date: '2030-06-01', reached: 100, asked: 70, drafted: 20, published: 10,
			items: 100, plannerMinutes: 10, minutesPerChart: 1 }],
		typeCounts: chartTypeCounts([
			{ date: '2030-06-01', proposed: { bar: 2 }, saved: { bar: 1 }, published: { bar: 1 } },
			{ date: '2030-06-02', proposed: null, saved: null, published: { bar: 9 } }
		], { start: '2030-06-01', end: '2030-06-02' }),
		windowDays: 2, knobs: consoleConfig()
	});
	const expected = ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-1', '--chart-2', '--chart-3'];
	await expect(page.locator('[data-flow-shape="diagram"]')).toBeVisible();
	expect(await page.locator('[data-flow-shape="diagram"] rect').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('fill'))))
		.toEqual(expected.map((token) => `var(${token})`));
	await page.setViewportSize({ width: 390, height: 900 });
	await expect(page.locator('[data-flow-shape="stepped"]')).toBeVisible();
	expect(await page.locator('.stage-swatch').evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).style.background)))
		.toEqual(['--chart-1', '--chart-1', '--chart-2', '--chart-2', '--chart-3', '--chart-3', '--chart-4'].map((token) => `var(${token})`));
	await expect(page.locator('[data-flow-shape="stepped"]')).toContainText('Did not survive the checks: 10 (10%)');
	const types = page.getByRole('table', { name: 'Charts by type' });
	await expect(types).toHaveAccessibleDescription('Recorded subtotals use complete tracking from 1 of 2 selected UTC days.');
	const bar = types.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'bar', exact: true }) });
	await expect(bar.getByRole('cell')).toHaveText([/Missing\s*Recorded: 2/, /Missing\s*Recorded: 1/, '10']);
	await expect(types.getByRole('row', { name: 'dot Missing Missing 0' })).toBeVisible();
});

test.describe('daily refusal inspection', () => {
	test.use({ hasTouch: true });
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
		await plot.locator('circle').tap();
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
	await page.getByRole('radio', { name: 'extract', exact: true }).check();
	await expect(page.locator('[data-failed-rule-divisor]')).toContainText('1 recorded failure at extract');
	await expect(page.locator('[data-failure-ledger]')).toContainText('Empty body');
	await expect(page.locator('[data-failure-ledger]')).not.toContainText('Source permission');
	await expect(page.locator('[data-failure-item], [data-source-losses], [data-failure-rows]')).toHaveCount(0);
	await page.locator('[data-failure-ranking]').focus();
	await page.keyboard.press('ArrowLeft');
	await expect(page.locator('[data-readout="failed-rule-trends"]')).toContainText('0 failures');
	expect(errors).toEqual([]);
});

test('timing-rule inspection keeps both events on a changed day', async ({ page }) => {
	await drawClient(page, code, 'StageTimings', {
		days: ['2026-09-01', '2026-09-02'].map((date) => ({
			date, items: 1, fetch: { ms: 10, timed: 1 },
			extract: { ms: 20, timed: 1 }, summarize: { ms: 100, timed: 1 }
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

test('histogram bars and inspection swatches use the same named quantity', async ({ page }) => {
	const barToken = SERIES_TOKENS['reading-prompt'];
	await drawClient(page, code, 'TimeHistogram', {
		times: { n: 2, median: 1000, p95: 2000, fastest: 500, slowest: 2000,
			bins: [{ from: 0, to: 1, n: 1, throughPct: 50 }, { from: 1, to: 2, n: 1, throughPct: 100 }] },
		name: 'reading', subject: 'Seconds to read a prompt', verb: 'read', noun: 'prompt', nouns: 'prompts',
		noRuleReason: 'This pooled window has no date axis.', width: 390, height: 220,
		barToken
	});
	await expect(page.locator('[data-hist-bin] rect').first()).toHaveAttribute('fill', `var(${barToken})`);
	expect(await page.locator('[data-readout-row="Read in this band"] .readout-swatch').evaluate((node) => (node as HTMLElement).style.background)).toBe(`var(${barToken})`);
	await expect(page.locator('[data-histogram="cumulative"]')).toHaveAttribute('stroke', 'var(--color-text)');
	await expect(page.locator('svg[data-chart="time-histogram"]')).toHaveAttribute('data-chart-name', 'reading');
});

test('elapsed markers stay inside a narrow frame and retain a zero beside an unknown day', async ({ page }) => {
	const width = 390;
	await page.setViewportSize({ width, height: 900 });
	await drawClient(page, code, 'DurationStack', { width: width - 24, number_format: numberFormat });
	await expect(page.locator('[data-stack-elapsed]')).toHaveCount(2);
	await expect(page.locator('[data-model-rule-name="item-time"]')).toHaveAttribute('data-model-rule-from', '2026-09-01');
	await expect(page.locator('[data-model-rule-name="item-time"]')).toHaveAttribute('data-model-rule-to', '2026-09-03');
	await expect(page.locator('[data-stack-overlap]')).toHaveCount(1);
	await expect(page.locator('[data-stack-elapsed="2026-09-02"]')).toHaveAttribute('data-elapsed-value', '0');
	await expect(page.locator('[data-stack-elapsed="2026-09-03"]')).toHaveCount(0);
	await expect(page.locator('[data-stack-reconciliation-key]')).toContainText('Solid crossbar: Elapsed time');
	await page.locator('[data-chart-name="item-time"]').focus();
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('ArrowLeft');
	await expect(page.locator('[data-readout-row="Elapsed time"]')).toContainText('5');
	await expect(page.locator('[data-readout-row="Overlap"]')).toContainText('3');
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
