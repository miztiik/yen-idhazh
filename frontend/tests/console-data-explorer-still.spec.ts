import { expect, test } from './support/browser';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildFeedLedgers, FEED_LEDGERS } from './support/feed-ledgers';
import { buildLedger } from './support/ledger-lifecycle';
import { ledgerArchiveBaseUrl } from '../src/lib/server/config';
import { parseLedgerCatalog } from '../src/lib/data/ledger-catalog';
import { explorerAddress } from '../src/lib/console/explorer/address';
import {
	chooseExplorerQuestion,
	expectAnswer,
	openExplorer,
	runExplorer,
	tableRows
} from './support/explorer-answer';

const PINNED = '2026-10-23';

test('the static fallback opens a bookmarked question and reloads without server layout data', async ({ page, context }) => {
	const origin = ledgerArchiveBaseUrl();
	let releaseRegistry!: () => void;
	const registryReady = new Promise<void>((ready) => { releaseRegistry = ready; });
	await context.route(`${origin}/**`, async (route) => {
		await registryReady;
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ families: [] }) });
	});
	const serverData: string[] = [];
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await context.route('**/console/data-explorer/**', (route) => {
		if (route.request().isNavigationRequest()) {
			return route.fulfill({ status: 200, contentType: 'text/html', path: resolve('build', '404.html') });
		}
		if (new URL(route.request().url()).pathname.endsWith('/__data.json')) {
			serverData.push(route.request().url());
			return route.fulfill({ status: 404 });
		}
		return route.continue();
	});
	const statement = "SELECT * FROM (VALUES ('a', 20, 3), ('b', 10, 5)) AS grouped(name, ms, jobs)";
	const address = await explorerAddress({ basePath: '/console/data-explorer/', ledgers: [], days: 14, statement });
	await page.clock.setFixedTime(`${PINNED}T12:00:00Z`);
	await page.goto(address.href, { waitUntil: 'domcontentloaded' });
	await expect(page.locator('[data-explorer-action-line]')).toContainText('Loading the table registry.');
	await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeDisabled();
	await page.getByRole('tab', { name: 'Chart', exact: true }).click();
	await expect(page.getByText('Run a question, and its answer can be drawn here.')).toBeVisible();
	await expect(page.locator('[data-reserved="data-explorer-shape"]')).toHaveCount(0);
	await page.getByRole('tab', { name: 'Table', exact: true }).click();
	releaseRegistry();
	await expect(page.locator('#explorer-sql')).toHaveValue(statement);
	await expect(page.locator('[data-explorer-answer]')).toHaveCount(0);
	const sources = page.locator('.console-route-content + [data-console-data-dates]');
	await expect(sources).toHaveCount(1);
	await expect(sources.locator('[data-source-kind]')).toHaveCount(0);
	await runExplorer(page);
	await expectAnswer(page, 'table');
	expect(await tableRows(page)).toEqual([['a', '20', '3'], ['b', '10', '5']]);
	await page.getByRole('tab', { name: 'Chart', exact: true }).click();
	await expect(page.locator('[data-reserved="data-explorer-shape"]')).toHaveCount(0);
	await expect(page.locator('[data-shape-choice="rankedList"] input')).toBeChecked();
	await expect(page.locator('[data-ranked-list="Ranked by ms"]')).toBeVisible();
	await page.locator('[data-shape-choice="pairedScatter"]').click();
	await expect(page.locator('[data-state="too-few"]')).toContainText('readings this chart needs');
	await page.getByRole('tab', { name: 'Table', exact: true }).click();
	expect(await tableRows(page)).toEqual([['a', '20', '3'], ['b', '10', '5']]);
	await context.route('**/console/band.json', (route) => route.fulfill({ status: 404 }));
	await page.reload();
	await expect(page.locator('#explorer-sql')).toHaveValue(statement);
	await expect(page.locator('[data-explorer-answer]')).toHaveCount(0);
	await runExplorer(page);
	await expectAnswer(page, 'table');
	expect(await tableRows(page)).toEqual([['a', '20', '3'], ['b', '10', '5']]);
	expect(serverData).toEqual([]);
	expect(errors).toEqual([]);
});

/** One real query and chart interaction cover the workbench, not every chart transition. */
test('a reader loads real ledgers, queries them, and draws the answer', async ({ page, context }) => {
	const repository = test.info().outputPath('repository');
	const source = join(repository, 'state');
	await buildFeedLedgers(source);
	const registry = JSON.parse(readFileSync(resolve('..', 'config', 'ledgers.json'), 'utf8'));
	mkdirSync(join(repository, 'config'), { recursive: true });
	const registryPath = join(repository, 'config', 'ledgers.json');
	writeFileSync(registryPath, JSON.stringify(registry));
	const origin = ledgerArchiveBaseUrl();
	expect(origin).not.toBe('');
	const requests: string[] = [];
	let holdFirstRun = false;
	let releaseRun!: () => void;
	const readyToRead = new Promise<void>((ready) => { releaseRun = ready; });
	page.on('request', (request) => requests.push(request.url()));
	await context.route(`${origin}/**`, async (route) => {
		const relative = route.request().url().slice(origin.length + 1).split('?')[0];
		if (relative !== 'config/ledgers.json' && !relative.startsWith('state/compact/')) return route.abort('blockedbyclient');
		if (holdFirstRun && relative.includes('/selected-articles/') && relative.endsWith('.parquet')) await readyToRead;
		const file = join(repository, ...relative.split('/'));
		return existsSync(file) ? route.fulfill({ status: 200, body: readFileSync(file) }) : route.fulfill({ status: 404 });
	});
	await page.setViewportSize({ width: 1280, height: 900 });
	await openExplorer(page, PINNED);
	await expect(page.locator('[data-console-window-line]')).toHaveText('14 days (UTC)');
	await chooseExplorerQuestion(
		page,
		['selected-articles', 'host-fingerprint'],
		'SELECT d.date, count(*) AS rows, max(h.cores) AS cores, ' +
			'max(d.title) AS title FROM "selected-articles" d CROSS JOIN "host-fingerprint" h ' +
			'GROUP BY d.date ORDER BY d.date'
	);
	await expect(page.locator('[data-ledger-name] input[type="checkbox"]')).toHaveCount(0);
	await expect(page.locator('[data-workbench-region="ledgers"]')).not.toContainText('availability not established');
	const statement = await page.locator('#explorer-sql').inputValue();
	await page.locator('[data-ledger-name="published"]').click();
	await expect(page.locator('#explorer-sql')).toHaveValue(statement);
	await expect(page.locator('[data-explorer-columns]')).toContainText('"published"');
	const dates = page.locator('.console-route-content + [data-console-data-dates]');
	await dates.locator('summary').press('Enter');
	await expect(dates.locator('[data-source-status]')).toHaveText('Planned repository coverage (not read).');
	await expect(dates.locator('[data-source-kind="repository"][data-range-from="2026-10-19"][data-range-to="2026-10-21"]')
		.filter({ hasText: 'selected-articles' })).toHaveCount(1);
	const refresh = dates.getByRole('button', { name: 'Refresh registry', exact: true });
	holdFirstRun = true;
	try {
		await page.getByRole('button', { name: 'Run', exact: true }).click();
		await expect(dates.locator('[data-source-status]')).toHaveText('Waiting for the current answer.');
		await expect(dates.locator('[data-source-kind]')).toHaveCount(0);
		await expect(refresh).toBeDisabled();
	} finally {
		releaseRun();
	}
	await expectAnswer(page, 'table');
	await expect(dates.locator('[data-source-status]')).toHaveText('Repository coverage for the last answer.');
	const coverage = dates.locator('[data-source-kind="repository"]');
	const executed = await coverage.allTextContents();
	expect(executed.join(' ')).toContain('selected-articles');
	const from = page.getByLabel('From (UTC)');
	const to = page.getByLabel('To (UTC)');
	const originalFrom = await from.inputValue();
	const originalTo = await to.inputValue();
	await from.fill('2026-10-18');
	await to.fill('2026-10-20');
	await expect(coverage).toHaveText(executed);
	expect(await tableRows(page)).toEqual([
		['2026-10-19', '1', '4', 'Caf\u00e9 \u6771\u4eac'],
		['2026-10-20', '1', '4', 'Caf\u00e9 \u6771\u4eac']
	]);
	for (const ledger of FEED_LEDGERS) {
		await expect(page.locator(`[data-ledger-name="${ledger}"]`)).toBeVisible();
	}
	await expect.poll(() => page.locator('[data-site-footer]').evaluate((footer) =>
		footer.getBoundingClientRect().top -
		document.querySelector('[data-workbench-region="answer"]')!.getBoundingClientRect().bottom
	), 'the result must finish before the footer begins').toBeGreaterThanOrEqual(0);
	const themeBefore = await page.locator('html').getAttribute('data-theme');
	await page.locator('[data-console-topbar]').getByRole('button', { name: 'Menu' }).click();
	await page.locator('[data-console-topbar] [data-theme-toggle]').click();
	await expect(page.locator('html')).toHaveAttribute('data-theme', themeBefore === 'light' ? 'dark' : 'light');

	await page.getByRole('tab', { name: 'Chart' }).click();
	await expect(page.locator('[data-answer-span], #data-explorer-rows [data-source-kind]')).toHaveCount(0);
	await expect(coverage).toHaveText(executed);
	await page.locator('[data-shape-choice="partsOfOne"]').click();
	await expect(page.locator('[data-shape-choice="partsOfOne"] input')).toBeChecked();
	const chart = page.locator('[data-chart-type="partsOfOne"][data-chart-name="data-explorer-shape"]');
	await expect(chart).toBeVisible();
	await expect(chart.getByLabel('rows: 1', { exact: true }).first()).toBeVisible();
	await chart.scrollIntoViewIfNeeded();
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	await chart.locator('[data-readout-at]').first().hover();
	await expect(page.locator('[data-chart-tooltip="data-explorer-shape"]')).toBeVisible();
	await expect(page.locator('[data-chart-tooltip="data-explorer-shape"]')).toContainText('2026-10-19');
	await expect(page.locator('[data-chart-tooltip="data-explorer-shape"]')).toContainText('cores');
	await page.keyboard.press('Escape');
	await expect(page.locator('[data-chart-tooltip]')).toHaveCount(0);
	await chart.getByRole('list').focus();
	await page.keyboard.press('ArrowDown');
	await expect(page.locator('[data-readout="data-explorer-shape"]')).toContainText('2026-10-20');
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(chart).toBeVisible();
	await expect.poll(() => page.evaluate(
		() => document.documentElement.scrollWidth <= document.documentElement.clientWidth
	)).toBe(true);
	await page.locator('[data-site-footer]').scrollIntoViewIfNeeded();
	await expect(page.locator('[data-back-to-top]')).toBeVisible();
	await expect(page.locator('.console-toolbar')).toHaveCSS('position', 'sticky');
	await page.locator('[data-back-to-top]').focus();
	await page.keyboard.press('Enter');
	await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
	await expect(page.locator('#console-route-title')).toBeFocused();
	await page.screenshot({ path: test.info().outputPath('workbench-top-narrow.png') });

	// Only the generated repository changes. The preview server keeps the same compiled site.
	registry.families[0].ledgers.push({
		name: 'runtime-report', prefix: ['feed-ingest-plan', 'runtime-report'], grain: 'raw-and-compact',
		publish_to_data_explorer: true, suffix: null
	});

	writeFileSync(registryPath, JSON.stringify(registry));
	await buildLedger(source, {
		ledger: 'runtime-report', catalog: parseLedgerCatalog(registry),
		pinned: '2026-10-22', days: [{ ago: 0, rows: 3 }], columns: { status: 'new packed rows' }
	});
	await page.setViewportSize({ width: 1280, height: 900 });
	await refresh.click();
	await expect(page.locator('[data-ledger-name="runtime-report"]')).toBeVisible();
	await expect(page.locator('[data-explorer-answer]')).toHaveCount(0);
	await expect(page.locator('.history-menu li')).toHaveCount(1);
	await expect(from).toHaveValue('2026-10-18');
	await expect(to).toHaveValue('2026-10-20');
	await expect(dates.locator('[data-source-status]')).toHaveText('Planned repository coverage (not read).');
	await to.fill(originalTo);
	await from.fill(originalFrom);
	await chooseExplorerQuestion(page, ['runtime-report'], 'SELECT status, count(*) AS rows FROM "runtime-report" GROUP BY status');
	await runExplorer(page);
	await expectAnswer(page, 'table');
	expect(await tableRows(page)).toEqual([['new packed rows', '3']]);
	await page.screenshot({ path: test.info().outputPath('compact-workbench.png') });
	await page.locator('[data-site-footer]').scrollIntoViewIfNeeded();
	await page.screenshot({ path: test.info().outputPath('workbench-footer-wide.png') });
	expect(requests.filter((url) => /\/state\/raw\/|api\.github\.com|\/contents\//.test(url))).toEqual([]);
	expect(requests.filter((url) => url === `${origin}/config/ledgers.json`)).toHaveLength(2);
});

test('the throughput example uses the staged rows and still reads legacy pairs before task packing', async ({ page, context }) => {
	const origin = ledgerArchiveBaseUrl();
	let packed = false;
	await context.route(`${origin}/**`, (route) => {
		const relative = route.request().url().slice(origin.length + 1).split('?')[0];
		if (!/^(?:config\/ledgers\.json|state\/compact\/[\w/.-]+)$/.test(relative)) {
			return route.abort('blockedbyclient');
		}
		const file = resolve('build', ...relative.split('/'));
		if (!packed && relative.startsWith('state/compact/task-performance/index/')) {
			const index = JSON.parse(readFileSync(file, 'utf8'));
			return route.fulfill({ json: { ...index, entries: [], coverage: [] } });
		}
		return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
	});
	await page.setViewportSize({ width: 1440, height: 900 });
	await openExplorer(page, '2026-08-20', { ready: false });
	const example = page.getByRole('button', { name: 'Prompt throughput by machine kind', exact: true });
	const pickThroughput = async () => {
		if (!(await example.isVisible())) await page.locator('.question-strip summary').click();
		await example.click();
	};
	await pickThroughput();
	await runExplorer(page);
	await expectAnswer(page, 'table');
	const counts = async () => Object.fromEntries((await tableRows(page)).map(([cpu, rate, jobs]) =>
		[cpu, { rate: Number(rate), jobs }]));
	const legacy = await counts();
	const primary = Object.keys(legacy).find((cpu) => legacy[cpu].jobs === '2');
	expect(primary, 'only the two retained Intel rows can supply a legacy rate').toBeDefined();
	expect(legacy[primary!].rate).toBeCloseTo((1300 + 860) / (117.74 + 78.18), 3);
	expect(Object.values(legacy).map((reading) => reading.jobs).sort()).toEqual(['1', '1', '2']);

	packed = true;
	const dates = page.locator('[data-console-data-dates]');
	await dates.locator('summary').click();
	await dates.getByRole('button', { name: 'Refresh registry', exact: true }).click();
	await runExplorer(page);
	await expectAnswer(page, 'table');
	const mixed = await counts();
	expect(mixed[primary!].rate).toBeCloseTo((2400 + 1300 + 860) / (80 + 117.74 + 78.18), 3);
	expect(Object.values(mixed).map((reading) => reading.jobs).sort()).toEqual(['1', '3']);
	await expect(page.getByRole('button', { name: 'p99 job time by machine kind' })).toHaveCount(0);
});

/** The File API is a distinct boundary: real bytes enter this tab, not a remote source. */
test('local Parquet stays on the page, works without a registry and is forgotten on Refresh', async ({ page, context }) => {
	const origin = ledgerArchiveBaseUrl();
	await context.route(`${origin}/**`, (route) => route.fulfill({ status: 503, body: 'Recorded unavailable registry' }));
	const requests: { url: string; method: string }[] = [];
	page.on('request', (request) => requests.push({ url: request.url(), method: request.method() }));
	await page.clock.setFixedTime(`${PINNED}T12:00:00Z`);
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto('/console/data-explorer/');
	await expect(page.getByText('Local files and questions without repository tables still work.', { exact: false })).toBeVisible();
	const picker = page.getByLabel('Import Parquet');
	await picker.setInputFiles(resolve('..', 'tests', 'fixtures', 'parquet', 'local-sales.parquet'));
	await expect(page.locator('[data-explorer-columns]')).toContainText('"local_1"');
	await expect(page.locator('[data-explorer-columns]')).toContainText('units');
	await page.locator('#explorer-sql').fill('SELECT product, units, note FROM "local_1" ORDER BY units');
	await runExplorer(page);
	await expectAnswer(page, 'table');
	expect(await tableRows(page)).toEqual([['tea', '2', '<script>not executable</script>'], ['coffee', '3', 'null']]);
	await expect(page.locator('[data-explorer-answer] script')).toHaveCount(0);
	await page.screenshot({ path: test.info().outputPath('local-workbench.png') });
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await page.locator('.editor-actions input').fill('Local sales');
	await page.getByRole('button', { name: 'Keep', exact: true }).click();
	await page.getByRole('button', { name: 'Remove local_1' }).click();
	await runExplorer(page);
	await expectAnswer(page, 'refused');
	await expect(page.locator('[data-state="refused"]').first()).toContainText('import its local Parquet file again');
	await picker.setInputFiles(resolve('..', 'tests', 'fixtures', 'parquet', 'local-sales.parquet'));
	await expect(page.getByRole('button', { name: 'Remove local_2' })).toBeVisible();
	const dates = page.locator('[data-console-data-dates]');
	await dates.locator('summary').click();
	await expect(dates.locator('#console-refresh-warning')).toHaveText('Refresh clears imported tables.');
	await dates.getByRole('button', { name: 'Refresh registry', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Remove local_2' })).toHaveCount(0);
	await expect(page.locator('[data-explorer-answer]')).toHaveCount(0);
	await expect(dates.getByRole('status')).toContainText('The registry did not load.');
	await page.locator('#explorer-sql').fill('SELECT 42 AS answer');
	await runExplorer(page);
	await expectAnswer(page, 'table');
	expect(await tableRows(page)).toEqual([['42']]);
	expect(requests.filter((request) => request.method !== 'GET')).toEqual([]);
	expect(requests.filter((request) => request.url.startsWith(origin) && !request.url.includes('config/ledgers.json'))).toEqual([]);
});
