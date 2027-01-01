/** One native Summaries journey and independent real-ledger transport boundaries, not a presentation matrix. */
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from './support/door-page';
import { revealPanelGroups } from './support/console-window/controls';
import { buildLedger, buildRows, serveToPage } from './support/ledger-lifecycle';
import { LIVE_INDEX_STAMP, type LiveIndex } from '../src/lib/data/live-index';

const panelIds = ['model-cards', 'model-throughput', 'item-cost', 'call-ending', 'faithfulness',
	'score-cost', 'summary-length', 'summary-input', 'merged-stories', 'top-stories-coverage', 'top-stories-reasons', 'top-stories-cuts'];
const publishedWindowPanels = ['merged-stories', 'top-stories-coverage', 'top-stories-reasons', 'top-stories-cuts'];
const nativePanels = panelIds.filter((id) => !['model-cards', ...publishedWindowPanels].includes(id));

test.beforeEach(async ({ context }) => {
	await context.addInitScript(() => Object.defineProperty(globalThis, '__ARCHIVE_BASE_URL__', { value: '', configurable: true }));
});

test('the integrated Summaries route reads the native record and keeps all panels in declared order', async ({ page }) => {
	const requests: string[] = [];
	const faults: string[] = [];
	page.on('request', (request) => requests.push(new URL(request.url()).pathname));
	page.on('pageerror', (error) => faults.push(error.message));
	page.on('console', (entry) => { if (entry.type() === 'error') faults.push(entry.text()); });
	page.on('response', (response) => { if (response.status() === 404) faults.push(response.url()); });
	const initialPage = await page.goto('/console/model/');
	expect(await initialPage!.text()).not.toContain('data-grouping-total');
	await expect(page).toHaveTitle(/Summaries/);
	await expect(page.locator('[data-console-panels="model"]')).toHaveAttribute('data-route-state', 'ok');
	expect(await page.locator('[data-console-panel-id]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-console-panel-id')))).toEqual(panelIds);
	await expect(page.locator('[data-model-cards] [data-kpi]')).toHaveCount(7);
	await expect(page.locator('[data-console-panel-id="recorded-only"]')).toHaveCount(0);
	await expect(page.locator('[data-console-panel-id="refusing-rule"], [data-model-query="refusing-rule"], [data-failure-stages]')).toHaveCount(0);
	await expect(page.locator('[data-console-panel-id="model-change"], [data-model-query="model-change"], [href="#model-change"]')).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'What the model change moved', exact: true })).toHaveCount(0);
	await expect(page.locator('[data-candle]')).not.toHaveCount(0);
	await expect(page.locator('#digest-grouping')).toHaveAttribute('data-console-group-deferred', 'true');
	await expect(page.locator('#top-stories')).toHaveAttribute('data-console-group-deferred', 'true');
	expect(requests.filter((path) => path.includes('/story-clusters/') || path.includes('/selection-runs/'))).toEqual([]);
	await page.locator('#how-the-summaries-held-up').scrollIntoViewIfNeeded();
	await expect(page.locator('[data-run-length]')).not.toHaveCount(0);
	await expect(page.locator('[data-histogram="item-writing"]')).toHaveCount(1);
	await expect(page.locator('[data-chart-name="faithfulness"]')).not.toHaveCount(0);
	await expect(page.locator('[data-chart-name="faithfulness"] text').filter({ hasText: /^100%$/ }),
		'the faithfulness axis carries the percent sign its series declares').toHaveCount(1);
	await expect(page.locator('[data-console-panel-id="faithfulness"] [data-model-match-note]'))
		.toHaveText('For a flagged summary: Automated check found a possible mismatch. Read the original.');
	const input = page.locator('#summary-input');
	await input.scrollIntoViewIfNeeded();
	const inputWords = input.locator('[data-chart-name="summary-input-words"]');
	await expect(inputWords.locator('[data-input-box]')).not.toHaveCount(0);
	await expect(inputWords.locator('[data-series-line], [data-series-reading]')).toHaveCount(0);
	const measured = await inputWords.locator('[data-input-box]').last().getAttribute('data-input-box');
	const compression = input.locator('[data-chart-name="summary-input-compression"]');
	const dot = compression.locator('circle[data-series-point="Median compression"]');
	const meter = input.locator('[data-compression-meter]');
	await expect(meter.locator('time')).toHaveAttribute('datetime', measured!);
	await expect(input.locator('[data-input-word-reading]')).toContainText(/Min-max.*P25.*P50.*P75/);
	await expect(input.getByText('Reduction from input (%)', { exact: true })).toBeVisible();
	await expect(compression).toHaveAccessibleName(/Log scale/);
	const track = (await meter.locator('.track').boundingBox())!;
	const [first, last] = await compression.evaluate((svg) => {
		const grid = svg.querySelector('line[stroke="var(--chart-grid)"]')!;
		const { left, width } = svg.getBoundingClientRect();
		const ratio = width / Number(svg.getAttribute('width'));
		return ['x1', 'x2'].map((edge) => left + Number(grid.getAttribute(edge)) * ratio);
	});
	expect(Math.abs(track.x - first)).toBeLessThan(1);
	expect(Math.abs(track.x + track.width - last)).toBeLessThan(1);
	await expect(dot).toHaveCount(1);
	await expect(dot).toHaveAttribute('data-series-day', measured!);
	await expect(input.locator('summary')).toHaveCount(0);

	await inputWords.press('Enter');
	const tip = page.locator('[data-chart-tooltip="summary-input-words"]');
	await expect(tip).toBeVisible();
	await expect(tip).toContainText(/Shortest input.*P25.*Median \(P50\).*P75.*Longest input/s);
	await expect(tip).toContainText('2,612 -> 1,923 words (689 removed). Summary produced.');
	await inputWords.press('ArrowLeft');
	await expect(meter.locator('time')).toHaveAttribute('datetime', '2026-08-19');
	await expect(dot, 'a missing compression day cannot borrow a dot from a neighboring day').toHaveCount(0);
	await inputWords.press('Escape');
	await expect(tip).toHaveCount(0);
	await expect(dot).toHaveAttribute('data-series-day', measured!);
	const cutPlot = input.locator('[data-chart-name="article-input-cuts"]');
	await expect(cutPlot.locator('[data-series-bar][data-series-day="2026-08-17"]')).toHaveCount(5);
	await expect(cutPlot.locator('path.round-stack-top[data-series-stack-outline="2026-08-17"]')).toHaveCount(1);
	await expect(input.locator('[data-input-cut-reading]')).toContainText('Other feeds: 1');

	const cutHelp = input.getByRole('button', { name: 'How to read article cuts' });
	await cutHelp.press('Enter');
	await expect(input.getByText('Cuts from other feeds are counted separately.', { exact: false })).toBeVisible();
	await cutHelp.press('Escape');
	const method = input.getByRole('button', { name: 'How to read input length and compression' });
	await method.focus();
	await method.press('Enter');
	await expect(method).toHaveAttribute('aria-expanded', 'true');
	await expect(input.getByText('A cut article that produced no summary', { exact: false })).toBeVisible();
	await method.press('Escape');
	await expect(method).toHaveAttribute('aria-expanded', 'false');
	await page.getByText('Daily figures', { exact: true }).click();
	await expect(page.locator('[data-instrument="coherence"]')).toHaveCount(0);
	await expect(page.locator('[data-model-table] tbody tr').first()).toBeVisible();
	await expect(page.locator('[data-model-cards-note]')).toContainText('Newest recorded day: 2026-08-20 UTC.');
	await expect(page.locator('[data-kpi="Published summaries checked"]')).toBeVisible();
	await page.locator('[data-window-preset="7"]').click();
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-days', '7');
	const queries = page.locator('[data-model-query]:not([data-model-query="merged-stories"]):not([data-model-query^="top-stories-"])');
	await expect(queries).toHaveCount(nativePanels.length);
	for (const query of await queries.all()) {
		await expect(query).toHaveAttribute('data-query-asked', '7');
		await expect(query).toHaveAttribute('data-query-state', 'ready');
	}
	const days = await page.locator('[data-model-table] tbody th').allTextContents();
	expect(days.length).toBeGreaterThan(0);
	expect(days.every((day) => day >= '2026-08-14' && day <= '2026-08-20')).toBe(true);
	const grouping = page.locator('#merged-stories');
	await grouping.scrollIntoViewIfNeeded();
	await expect(page.locator('#digest-grouping')).not.toHaveAttribute('data-console-group-deferred', 'true');
	const zero = grouping.locator('[data-series-point][data-series-day="2026-08-20"]');
	await expect(zero).toHaveCount(2);
	await expect(grouping.locator('[data-series-bar], [data-series-zero]')).toHaveCount(0);
	await expect(grouping.locator('[data-grouping-total]')).toContainText('0 of 8 assessed articles were in story groups');
	await expect(grouping.locator('[data-grouping-coverage]')).toContainText('1 of 7 dates with observations');
	await page.locator('#top-stories').scrollIntoViewIfNeeded();
	await expect(page.locator('#top-stories-coverage [data-top-stories-coverage-lede]'))
		.toContainText('3 top stories selected across 1 day; 1 of 2 eligible multi-outlet clusters led (50%).');
	await expect(page.locator('#top-stories-reasons [data-top-stories-reasons-lede]'))
		.toContainText('2 of 3 leads won on a real signal');
	await expect(page.locator('#top-stories-reasons [data-top-stories-medians]'))
		.toContainText('Window lead medians: score');
	await expect(page.locator('#top-stories-cuts [data-top-stories-cuts-lede]'))
		.toContainText('5 of 8 evaluated articles were omitted across 1 API day.');
	await expect(page.locator('#top-stories-cuts [data-top-stories-cap-tax]'))
		.toContainText('Cap tax: 1 diversity-capped candidate scored above the cutoff');
	const packed = (suffix: string) => requests.filter((path) => path.includes('/story-clusters/') && path.endsWith(suffix));
	expect(packed('2026/08/20.parquet')).not.toHaveLength(0);
	expect(packed('2026/08/01.parquet')).toHaveLength(0);
	await page.locator('[data-window-preset="30"]').click();
	await expect(grouping.locator('[data-grouping-coverage]')).toContainText('2 of 30 dates with observations');
	expect(packed('2026/08/01.parquet')).not.toHaveLength(0);
	await expect(grouping.locator('[data-series-point]:is([data-series-day="2026-08-01"], [data-series-day="2026-08-19"])')).toHaveCount(0);
	expect(requests.filter((path) => /\/digest\/.*\/digest\.json|holdout-pairs/.test(path))).toEqual([]);
	expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
	await grouping.screenshot({ path: test.info().outputPath('summaries-grouping.png') });
	const bubblePlot = page.locator('[data-chart-name="score-cost-bubbles"]');
	await expect(bubblePlot.locator('thead time')).toHaveAttribute('datetime', '2026-08-20');
	await expect(page.locator('[data-readout="score-cost-bubbles"] [data-readout-subject]'))
		.toContainText('2026-08-20 UTC');
	await expect(page.locator('[data-console-panel-id="score-cost"] summary')).toHaveCount(0);
	await page.locator('a[href*="/console/judgement/"]').first().click();
	await expect(page).toHaveTitle(/Judgement/);
	await expect(page.getByText('Selected digest (UTC)')).toBeVisible();
	await expect(page.locator('#merged-stories, #holdout-margin')).toHaveCount(0);
	expect(faults).toEqual([]);
});

test('the story-group tab labels stay whole and visible in two rows on a phone', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 800 });
	await page.goto('/console/model/');
	await page.locator('#digest-grouping').scrollIntoViewIfNeeded();
	const bar = page.getByRole('tablist', { name: 'Digest story clustering views' });
	await expect(bar.getByRole('tab')).toHaveCount(5);
	expect(await bar.evaluate((node) => {
		const tabs = [...node.querySelectorAll('[role="tab"]')];
		return {
			spilled: tabs.filter((tab) => tab.scrollWidth > tab.clientWidth + 1).map((tab) => tab.textContent!.trim()),
			hidden: node.scrollWidth > node.clientWidth + 1,
			rows: new Set(tabs.map((tab) => Math.round(tab.getBoundingClientRect().top))).size
		};
	})).toEqual({ spilled: [], hidden: false, rows: 2 });
});

test('live Summaries reach past the deployed dates and keep grouping through packing and a snapshot failure', async ({ page, context }, info) => {
	const itemsFirst = '2026-08-20';
	const evaluationsFirst = '2026-08-21';
	const commonEnd = '2026-08-22';
	const itemEnd = '2026-08-23';
	const staged = info.outputPath('summaries-staged');
	const live = info.outputPath('summaries-live');
	const replacement = info.outputPath('summaries-refreshed');
	const groupingPack = info.outputPath('grouping-pack');
	const items = {
		run_id: 'summary-run', model_id: 'summary-model',
		prefill_ms: 1000, decode_ms: 2000, input_tokens: 100, cached_tokens: 20, output_tokens: 20,
		label_input_tokens: 20, label_cached_tokens: 0, summary_finish_reason: 'length', label_finish_reason: 'stop',
		item_ended_at: `${commonEnd}T01:02:03Z`, item_total_ms: 120_000, source_words: 467
	};
	const evaluations = {
		run_id: 'first-evaluation', model_id: 'summary-model',
		hhem: 0.8, hhem_delta: 0, score_ms: 2000, scored_at: `${evaluationsFirst}T06:12:00Z`, summary_words: 30, compression: 0.3
	};
	await buildLedger(staged, { ledger: 'item-health', pinned: itemsFirst, days: [{ ago: 0, rows: 1 }], columns: items });
	await buildLedger(staged, { ledger: 'summary-quality-evals', pinned: evaluationsFirst,
		days: [{ ago: 0, rows: 1 }], columns: evaluations });
	await buildLedger(live, { ledger: 'item-health', pinned: itemEnd,
		days: [{ ago: 2, rows: 1 }, { ago: 1, rows: 1 }, { ago: 0, rows: 1 }], columns: items });
	await buildLedger(live, { ledger: 'summary-quality-evals', pinned: commonEnd,
		days: [{ ago: 0, rows: 2 }], columns: {
			...evaluations, run_id: 'next-evaluation', hhem: 0.9, score_ms: 5000, scored_at: `${commonEnd}T06:12:00Z`, summary_words: 50
		} });
	await buildLedger(replacement, { ledger: 'item-health', pinned: itemEnd, days: [{ ago: 0, rows: 2 }], columns: items });
	const setup = { recipe_sha256: 'a'.repeat(64) };
	await buildRows(groupingPack, 'story-clusters', [
		{ covers: commonEnd, rows: [{ ...setup, date: commonEnd, items_published: 4, items_grouping_eligible: 3,
			items_folded: 0, groups_with_folds: 0, largest_group_size: 0 }] },
		{ covers: itemEnd, rows: [{ ...setup, date: itemEnd, items_published: 6, items_grouping_eligible: 5,
			items_folded: 2, groups_with_folds: 2, largest_group_size: 2 }] }
	]);
	await serveToPage(context, staged, 'item-health');
	await serveToPage(context, staged, 'summary-quality-evals');
	await serveToPage(context, info.outputPath('grouping-not-packed'), 'story-clusters');
	await buildRows(staged, 'selection-runs', [{ covers: itemsFirst, rows: [] }]);
	await buildRows(staged, 'selected-top-stories', [{ covers: itemsFirst, rows: [] }]);
	await serveToPage(context, staged, 'selection-runs');
	await serveToPage(context, staged, 'selected-top-stories');

	async function liveDay(root: string, ledger: string, covers: string, rows: number) {
		const [year, month, day] = covers.split('-');
		const bytes = await readFile(join(root, 'compact', ledger, 'daily', year, month, `${day}.parquet`));
		return { path: `/summaries-live-fixture/state/live/${ledger}/${year}/${month}/${day}.parquet`, bytes,
			entry: { covers, rows, bytes: bytes.length, file_sha256: createHash('sha256').update(bytes).digest('hex') } };
	}
	const early = await liveDay(live, 'item-health', evaluationsFirst, 1);
	const shared = await liveDay(live, 'item-health', commonEnd, 1);
	let newest = await liveDay(live, 'item-health', itemEnd, 1);
	const score = await liveDay(live, 'summary-quality-evals', commonEnd, 2);
	const noGroups = await liveDay(groupingPack, 'story-clusters', commonEnd, 1);
	const folded = await liveDay(groupingPack, 'story-clusters', itemEnd, 1);
	let generated = `${itemEnd}T12:00:00Z`;
	let incomplete = true;
	let malformed = false;
	let groupingReads = 0;
	await context.addInitScript(() => Object.defineProperty(globalThis, '__LIVE_BASE_URL__', {
		value: `${location.origin}/summaries-live-fixture`
	}));
	await page.route('**/summaries-live-fixture/state/live/**', (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith('/index.json')) {
			if (malformed) return route.fulfill({ body: 'not JSON' });
			const manifest: LiveIndex = { version: LIVE_INDEX_STAMP, generated_at_utc: generated, max_tail_days: 7,
				ledgers: {
					'item-health': { compact_through: itemsFirst, days: [early.entry, shared.entry, newest.entry] },
					'summary-quality-evals': { compact_through: evaluationsFirst, days: [score.entry] },
					'story-clusters': { compact_through: null, days: [noGroups.entry, folded.entry] }
				} };
			return route.fulfill({ json: manifest });
		}
		const file = [early, shared, newest, score, noGroups, folded].find((entry) => entry.path === path);
		if (file === undefined) throw new Error(`Unexpected live file request: ${path}`);
		if (file === folded) groupingReads += 1;
		return route.fulfill({ body: incomplete && file === score ? file.bytes.subarray(0, -1) : file.bytes });
	});

	await page.goto('/console/model/');
	await page.locator('[data-window-preset="7"]').click();
	await revealPanelGroups(page);
	const query = (id: string) => page.locator(`[data-model-query="${id}"]`);
	const grouping = query('merged-stories');
	const groupingTotal = grouping.locator('[data-grouping-total]');
	await expect(grouping).toHaveAttribute('data-range-to', itemEnd);
	await expect(groupingTotal).toContainText('4 of 8 assessed articles were in story groups (50%)');
	await expect(grouping.locator('[data-grouping-coverage]')).toContainText('2 of 7 dates with observations');
	await expect(grouping.locator('[data-grouping-coverage]')).toContainText('8 of 10 published articles assessed');
	const groupedLine = grouping.locator('[data-series-line="Articles in story groups"]');
	const largestLine = grouping.locator('[data-series-line="Largest story group"]');
	await expect(groupedLine).toBeVisible();
	await expect(largestLine).toHaveAttribute('stroke-dasharray', '1 3');
	expect(await largestLine.getAttribute('d')).not.toBe(await groupedLine.getAttribute('d'));
	const dayReading = grouping.locator('[data-readout="merged-stories"]');
	for (const [label, value] of [['Articles in story groups', '4'], ['Largest story group', '2'],
		['Published', '6'], ['Assessed', '5'], ['Story groups', '2']]) {
		await expect(dayReading.locator(`[data-readout-row="${label}"] .readout-value`)).toHaveText(value);
	}
	const itemCost = query('item-cost');
	const itemRows = itemCost.locator('[data-item-cost-rows]');
	await expect(itemCost).toHaveAttribute('data-range-from', itemsFirst);
	await expect(itemCost).toHaveAttribute('data-range-to', itemEnd);
	await expect(itemRows).toHaveAttribute('data-item-cost-rows', '4');
	await expect(itemCost.locator('[data-coverage-exception]')).toContainText('Later records');
	for (const id of ['model-throughput', 'call-ending', 'faithfulness', 'score-cost', 'summary-length']) {
		const panel = query(id);
		const evaluation = ['faithfulness', 'score-cost', 'summary-length'].includes(id);
		await expect(panel).toHaveAttribute('data-range-from', evaluation ? evaluationsFirst : itemsFirst);
		await expect(panel).toHaveAttribute('data-range-to', commonEnd);
		if (evaluation) {
			await expect(panel.locator('[data-model-partial]')).toContainText(
				'Partial record. Live snapshot unavailable for 22 Aug 2026 UTC: the file could not be read.');
			await expect(panel.locator('[data-coverage-exception]')).toHaveAttribute('data-range-to', evaluationsFirst);
		}
	}
	await expect(query('model-throughput').locator(`[data-candle][data-date="${commonEnd}"]`).first()).toBeVisible();
	const cutoff = query('call-ending');
	await expect(cutoff.locator('[data-lede]')).toHaveText('3 cutoffs in 6 reported endings');
	await cutoff.getByText('Article detail', { exact: true }).click();
	await expect(cutoff.locator('[data-cutoff-detail-day]')).toHaveAttribute('data-cutoff-detail-day', commonEnd);
	await expect(cutoff.locator('[data-cutoff-ending="cutoff"]')).toHaveAttribute('data-cutoff-source-words', '467');
	await expect(cutoff.getByText('Observed cutoff range:', { exact: false })).toContainText('2 min');
	await cutoff.getByText('Daily counts', { exact: true }).click();
	await expect(cutoff.locator('[data-lede]')).toHaveText('3 cutoffs in 6 reported endings');
	await expect(query('faithfulness').locator('[data-lede]')).toHaveText('80% median faithfulness');
	await expect(query('faithfulness').locator('[data-model-rule-empty="faithfulness"]')).toContainText('the saved part of this window');

	const dates = page.locator('.console-route-content + [data-console-data-dates]');
	await dates.locator('summary').press('Enter');
	const liveSources = dates.locator('[data-source-kind="live"]');
	await expect(liveSources.filter({ hasText: 'summary-quality-evals' })).toHaveCount(0);
	await expect(liveSources.filter({ hasText: 'item-health' }).and(dates.locator(`[data-range-to="${itemEnd}"]`))).toHaveCount(1);
	await expect(liveSources.filter({ hasText: 'story-clusters' })).toHaveCount(1);
	await expect(dates.locator('[data-live-snapshot]')).toHaveAttribute('datetime', generated);
	await expect(dates.getByText('Figures included at build time update when the site is published again.')).toBeVisible();
	await expect(dates.getByText('Site built:', { exact: false })).toHaveCount(0);
	const cards = page.locator('[data-model-cards]');
	await expect(cards.locator('[data-model-cards-note]')).toContainText(`Newest recorded day: ${itemsFirst} UTC.`);
	await cards.getByText('Daily figures', { exact: true }).press('Enter');
	const daily = cards.locator('[data-model-table]');
	await expect(daily.locator('[data-instrument="coherence"]')).toHaveCount(0);
	await expect(daily.locator('tbody tr').first()).toBeVisible();
	await expect(daily.locator('tbody td[data-model-cell]').first()).not.toBeEmpty();
	const savedFigures = await daily.innerText();

	generated = `${itemEnd}T12:00:30Z`;
	newest = await liveDay(replacement, 'item-health', itemEnd, 2);
	incomplete = false;
	await dates.getByRole('button', { name: 'Refresh all telemetry' }).press('Enter');
	await expect(dates.locator('[data-live-snapshot]')).toHaveAttribute('datetime', generated);
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-days', '7');
	await expect(itemRows).toHaveAttribute('data-item-cost-rows', '5');
	await expect(query('faithfulness').locator('[data-lede]')).toHaveText('90% median faithfulness');
	await expect(query('score-cost').locator('[data-readout="score-cost-bubbles"] [data-readout-row="Median time"] .readout-value')).toHaveText('5 s');
	await expect(query('summary-length').locator('[data-run-length="next-evaluation"]')).toHaveAttribute('data-run-median', '50');
	await expect(page.locator('[data-model-partial]')).toHaveCount(0);
	await expect(liveSources.filter({ hasText: 'summary-quality-evals' }))
		.toHaveText('Live snapshot: 22 Aug 2026 UTC (summary-quality-evals).');
	expect(await daily.innerText()).toBe(savedFigures);

	await serveToPage(context, groupingPack, 'story-clusters');
	const readsBeforePacking = groupingReads;
	const refresh = dates.getByRole('button', { name: 'Refresh all telemetry' });
	await refresh.press('Enter');
	await expect(dates.locator('[data-source-kind="staged"]').filter({ hasText: 'story-clusters' })).toHaveCount(1);
	await expect(liveSources.filter({ hasText: 'story-clusters' })).toHaveCount(0);
	await expect(groupingTotal).toContainText('4 of 8 assessed articles were in story groups');
	expect(groupingReads).toBe(readsBeforePacking);

	malformed = true;
	await refresh.press('Enter');
	await expect(grouping.locator('[data-record-note]')).toContainText('Live snapshot could not confirm newer dates');
	await expect(groupingTotal).toContainText('4 of 8 assessed articles were in story groups');
	await expect(grouping).toHaveAttribute('data-range-to', itemEnd);
});

for (const state of ['quiet', 'missing', 'unreachable'] as const) {
	test(`native records show the ${state} state without inventing zero readings`, async ({ page, context }, info) => {
		const root = info.outputPath(`native-${state}`);
		mkdirSync(root, { recursive: true });
		for (const ledger of ['item-health', 'summary-quality-evals', 'story-clusters', 'selection-runs', 'selected-top-stories'] as const) {
			if (state !== 'missing') await buildRows(root, ledger, [{ covers: '2026-08-20', rows: [] }]);
			await serveToPage(context, root, ledger);
		}
		if (state === 'unreachable') {
			await context.route('**/state/compact/**/index/daily.json', (route) => route.abort('failed'));
		}

		await page.goto('/console/model/');
		await revealPanelGroups(page);
		await expect(page.locator('[data-console-panels="model"]')).toHaveAttribute('data-route-state', state);
		await expect(page.locator('[data-console-standing]')).toContainText('Native record:');
		for (const id of nativePanels) {
			const empty = page.locator(`[data-console-panel-id="${id}"] [data-empty-state]`);
			const notice = state === 'quiet' ? 'Nothing recorded.' : state === 'missing' ? 'Not published yet.' : 'Did not arrive.';
			if (id === 'summary-input') {
				await expect(empty).toHaveText(state === 'quiet'
					? ['No evaluated input lengths recorded.', 'No measured extraction cuts recorded.']
					: [notice, notice]);
			} else await expect(empty).toHaveText(notice);
			await expect(page.locator(`[data-console-panel-id="${id}"] [data-lede]`)).toHaveCount(0);
		}
		await expect(page.locator('#merged-stories [data-grouping-total]')).toHaveCount(0);
		for (const id of ['top-stories-coverage', 'top-stories-reasons', 'top-stories-cuts']) {
			await expect(page.locator(`[data-console-panel-id="${id}"] [data-lede]`)).toHaveCount(0);
		}
	});
}

test('pending native doors keep the waiting frame without a settled answer', async ({ page }) => {
	await page.route('**/state/compact/**/index/*.json', () => {});
	await page.goto('/console/model/');
	await expect(page.locator('[data-console-panels="model"]')).toHaveAttribute('data-route-state', 'loading');
	for (const id of [...nativePanels, ...publishedWindowPanels]) {
		await expect(page.locator(`[data-console-panel-id="${id}"] [data-reserved]`).first()).toHaveAttribute('data-panel-state', 'loading');
		await expect(page.locator(`[data-console-panel-id="${id}"] [data-lede]`)).toHaveCount(0);
	}
});

test('a quiet native window still names lost days and unread files', async ({ page, context }, info) => {
	const root = info.outputPath('native-partial');
	mkdirSync(root, { recursive: true });
	for (const ledger of ['item-health', 'summary-quality-evals', 'story-clusters', 'selection-runs', 'selected-top-stories'] as const) {
		await buildLedger(root, { ledger, pinned: '2026-08-20',
			days: [{ ago: 2, state: 'lost', setAside: 2 }, { ago: 1, state: 'empty' }, { ago: 0, state: 'empty' }] });
		await serveToPage(context, root, ledger);
	}
	await page.goto('/console/model/');
	await revealPanelGroups(page);
	await expect(page.locator('[data-console-panels="model"]')).toHaveAttribute('data-route-state', 'quiet');
	for (const id of nativePanels) {
		const panel = page.locator(`[data-console-panel-id="${id}"]`);
		await expect(panel.locator('[data-record-note]').first()).toContainText('2026-08-18');
		await expect(panel).toContainText('set aside');
		await expect(panel.locator('[data-lede]')).toHaveCount(0);
	}
});
