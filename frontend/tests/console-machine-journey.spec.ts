/** One shipped Hardware journey and its independent native transport/publication boundaries. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from './support/browser';
import { renderFrameCss } from '../scripts/build-frame-css.mjs';
import { LIVE_INDEX_STAMP, type LiveIndex } from '../src/lib/data/live-index';
import { buildRows } from './support/ledger-lifecycle';

const PANELS = [
	'slower-machines',
	'platform-mix', 'slower-on-same-work', 'memory-held', 'closest-to-memory',
	'context-headroom', 'article-cost', 'prompt-reuse', 'read-against-written'
];
const NATIVE = /\/state\/(?:compact|raw)\/(?:item-health|host-fingerprint|run-shards|task-performance)\//;

test.beforeEach(async ({ context }) => {
	await context.addInitScript(() => Object.defineProperty(globalThis, '__ARCHIVE_BASE_URL__', { value: '' }));
});

async function settled(page: Page): Promise<void> {
	await expect(page.locator('[data-console-panels="machine"]')).toHaveAttribute('data-route-state', 'ok');
}

test('Hardware reads native files, opens a dated answer and carries its window across a real tab', async ({ page }) => {
	const arrived: string[] = [];
	const privateRequests: string[] = [];
	const errors: string[] = [];
	const nativeRequests: string[] = [];
	page.on('response', (response) => {
		if (NATIVE.test(response.url()) && response.status() === 200) arrived.push(response.url());
		if (response.status() === 404) errors.push(`404: ${new URL(response.url()).pathname}`);
	});
	page.on('request', (request) => {
		if (NATIVE.test(request.url())) nativeRequests.push(request.url());
		if (/\/(?:run|plan)\.json|\/state\/.*(?:run-plan|prompt)/.test(request.url())) privateRequests.push(request.url());
	});
	page.on('pageerror', (error) => errors.push(error.message));
	page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
	await page.setViewportSize({ width: 1920, height: 900 });
	await page.goto('/console/machine/');
	await settled(page);
	await expect(page.locator('#console-route-title')).toHaveText('Hardware');
	await expect(page.locator('[data-source-kind="staged"][data-range-to="2026-08-20"]')
		.filter({ hasText: 'item-health' }).first()).toBeAttached();
	await expect(page.locator('[data-console-rail]')).toHaveCSS('position', 'sticky');
	const shellWidth = await page.locator('.frame').evaluate((node) => {
		const shell = node.querySelector('.console-shell')!;
		const rail = node.querySelector('[data-console-rail]')!;
		const frame = node.getBoundingClientRect();
		return {
			viewport: innerWidth, frame: frame.width,
			content: node.querySelector('.console-main')!.getBoundingClientRect().width,
			available: shell.getBoundingClientRect().width -
				rail.getBoundingClientRect().width - parseFloat(getComputedStyle(shell).columnGap)
		};
	});
	expect(shellWidth.frame, 'the default console must not keep its former centered cap').toBe(shellWidth.viewport);
	expect(shellWidth.content).toBeCloseTo(shellWidth.available, 1);
	const footer = page.getByRole('contentinfo');
	await expect(footer.getByRole('link')).toHaveText(['Back to digest', 'Source code']);
	expect(await footer.getByRole('link', { name: 'Back to digest' }).evaluate((link: HTMLAnchorElement) => link.href))
		.toBe(new URL('/', page.url()).href);
	await expect(page.locator('[data-console-topbar] [data-theme-toggle]')).toHaveCount(1);
	await expect(footer.locator('[data-theme-toggle]')).toHaveCount(0);
	await expect(page.locator('[data-console-nav] small')).toHaveCount(0);
	const selectedGlyph = page.locator('[data-console-tab="machine"] [data-route-glyph]');
	await expect(selectedGlyph.locator('svg')).toBeVisible();
	await expect(page.locator('#console-route-title svg')).toHaveCount(0);
	await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#151513');
	const firstComparison = page.locator('[data-console-panel-id="slower-machines"] [data-lede]');
	await expect(firstComparison).toBeVisible();
	expect(await firstComparison.evaluate((node) => node.getBoundingClientRect().bottom)).toBeLessThan(900);
	await page.screenshot({ path: test.info().outputPath('hardware-wide-dark.png') });
	const evidence = page.locator('[data-machine-evidence]');
	await expect(evidence.locator('summary')).toContainText('3 runs excluded from run count. Their articles still count.');
	await expect(page.locator('[data-machine-refused]')).not.toBeVisible();
	await evidence.locator('summary').focus();
	await page.keyboard.press('Enter');
	await expect(page.locator('[data-machine-refused]')).toBeVisible();
	await expect(page.locator('[data-refused-run]')).toHaveCount(3);
	await page.keyboard.press('Enter');
	await expect(page.locator('[data-machine-refused]')).not.toBeVisible();
	expect(await page.locator('[data-console-panel-id]').evaluateAll((nodes) =>
		nodes.map((node) => node.getAttribute('data-console-panel-id')))).toEqual(PANELS);
	await expect(page.locator('[data-console-panel-id] > header').getByRole('heading', { level: 3 })).toHaveCount(PANELS.length);
	for (const id of ['machine-cards', 'processor-lost', 'disk-reads', 'slowest-articles']) {
		await expect(page.locator(`[data-console-panel-id="${id}"], a[href$="#${id}"]`)).toHaveCount(0);
	}
	for (const ledger of ['item-health', 'host-fingerprint', 'run-shards']) {
		expect(arrived.some((url) => url.includes(`/${ledger}/index/`)), `${ledger} index arrived`).toBe(true);
		expect(arrived.some((url) => url.includes(`/${ledger}/`) && new URL(url).pathname.endsWith('.parquet')),
			`${ledger} native rows arrived`).toBe(true);
	}
	const fleet = page.locator('[data-fleet-shape]');
	await expect(fleet).toHaveCount(1);
	expect(Number(await fleet.getAttribute('data-fleet-placements'))).toBeGreaterThan(0);
	const history = page.locator('[data-console-panel-id="platform-mix"]');
	await expect(history).not.toContainText('Select a day for machine counts and jobs.');
	await expect(history).toContainText('Counts are recorded jobs, not unique physical machines.');
	const cacheLegend = history.locator('[data-fleet-identity-key]');
	await expect(cacheLegend).toHaveAttribute('aria-label', 'L3 counts for the selected day, bottom to top');
	expect(await cacheLegend.evaluate((legend) =>
		legend.getBoundingClientRect().top >= legend.previousElementSibling!.getBoundingClientRect().bottom))
		.toBe(true);
	await history.screenshot({ path: test.info().outputPath('hardware-cache-wide-dark.png') });
	await page.getByRole('button', { name: 'Switch to the light theme' }).click();
	await history.screenshot({ path: test.info().outputPath('hardware-cache-wide-light.png') });
	await page.getByRole('button', { name: 'Switch to the dark theme' }).click();
	const square = history.locator('[data-fleet-square]:not([data-fleet-square="l3:unmeasured"])').first();
	await square.scrollIntoViewIfNeeded();
	await square.hover();
	const key = await square.getAttribute('data-fleet-square');
	const swatch = cacheLegend.locator(`[data-fleet-kind="${key}"] > .chip`);
	const fill = await square.evaluate((node) => getComputedStyle(node).fill);
	expect(fill, 'the job square uses a solid fill').toMatch(/^rgb\(/);
	await expect(swatch).toHaveCSS('background-image', 'none');
	await expect(swatch).toHaveCSS('background-color', fill);
	const machineHover = page.locator('[data-chart-tooltip="machine-fleet"]');
	await expect(machineHover).toBeVisible();
	await expect(machineHover.locator('strong')).toHaveText(/\d{4}-\d{2}-\d{2} UTC \/ \d+ recorded jobs/);
	const breakdown = await machineHover.locator('dl > div').evaluateAll((rows) => rows.map((row) => ({
		label: row.querySelector('dt')!.textContent!.trim(),
		count: row.querySelector('dd')!.textContent!.trim(),
		colour: getComputedStyle(row.querySelector('.swatch')!).backgroundColor
	})));
	expect(breakdown.length).toBeGreaterThan(1);
	expect(await cacheLegend.locator('li').evaluateAll((rows) => rows.map((row) => ({
		label: row.querySelector('.chip + span')!.textContent!.trim(),
		count: row.querySelector('strong')!.textContent!.trim(),
		colour: getComputedStyle(row.querySelector('.chip')!).backgroundColor
	})))).toEqual(breakdown);
	await expect(machineHover).not.toContainText(/#[0-9a-f]{6}/i);
	await expect(machineHover).not.toContainText('tokens a second');
	await expect(machineHover.locator('p')).toHaveCount(0);
	const day = (await machineHover.locator('strong').textContent())!.split(' UTC')[0];
	const [largest] = breakdown;
	await square.click();
	const dayDetails = history.locator(`[data-fleet-jobs="${day}"]`);
	await expect(dayDetails).toBeVisible();
	await expect(dayDetails.locator('[data-readout-row]').filter({ hasText: largest.label })).toContainText(largest.count);
	expect(await dayDetails.locator('[data-fleet-job]').count()).toBeGreaterThan(0);
	await expect(dayDetails).toContainText('tokens a second');
	await dayDetails.getByRole('button', { name: 'Close the list' }).click();
	await history.locator('[data-fleet-square]').last().click();
	const newestJobs = history.locator('[data-fleet-jobs="2026-08-20"]');
	await expect(newestJobs.getByRole('columnheader')).toHaveText([
		'Run', 'Job or pipeline/task', 'Shard', 'Machine and L3', 'Digest speed', 'Council speed'
	]);
	await expect(newestJobs.locator('[data-fleet-job]')).toHaveCount(8);
	await expect(newestJobs.getByRole('row').filter({ hasText: 'digest/work' }).locator('.speed span:last-child')).toHaveText('30 tokens a second');
	await expect(newestJobs.getByRole('row').filter({ hasText: 'council/judge-content-similarity-judge' })
		.locator('.council-speed')).toHaveText(/Prefill: 40 tokens a second\s+Generation: 4 tokens a second/);
	await expect(newestJobs.getByRole('row').filter({ hasText: '2026-08-20-1' })
		.filter({ has: page.getByRole('cell', { name: 'work', exact: true }) }).locator('.speed span:last-child'))
		.toHaveText(['Speed not recorded', 'Speed not recorded']);
	await page.setViewportSize({ width: 1536, height: 900 });
	expect(await newestJobs.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
	await page.setViewportSize({ width: 1920, height: 900 });
	expect(arrived.some((url) => url.includes('/task-performance/') && new URL(url).pathname.endsWith('.parquet')))
		.toBe(true);
	await newestJobs.getByRole('button', { name: 'Close the list' }).click();
	const tokens = page.locator('[data-console-panel-id="read-against-written"]');
	await tokens.scrollIntoViewIfNeeded();
	const plot = tokens.locator('[data-chart-type="runSeries"]');
	await expect(plot).toBeVisible();
	await expect.poll(() => plot.evaluate((node) => {
		if (!(node instanceof SVGSVGElement)) throw new Error('Expected the actual run drawing.');
		return Math.abs(node.getBoundingClientRect().width - node.viewBox.baseVal.width);
	}), 'the chart must redraw in CSS pixels, not stretch its old coordinate frame').toBeLessThan(1);
	const readout = tokens.locator('[data-readout]');
	const heading = readout.locator('[data-readout-day]');
	const newestRun = await heading.textContent();
	const newestSelected = newestRun!.replace(/, the newest run$/, '');
	await plot.focus();
	expect(await plot.evaluate((node) => {
		const caption = node.closest('[data-console-panel-id]')!.querySelector('[data-token-unit]')!;
		const style = getComputedStyle(node);
		return node.getBoundingClientRect().top - parseFloat(style.outlineWidth) -
			parseFloat(style.outlineOffset) - caption.getBoundingClientRect().bottom;
	}), 'the focused plot must not overlap its unit caption').toBeGreaterThanOrEqual(0);
	await expect(heading).toHaveText(newestRun!);
	await expect(plot.locator('[data-trend-active]')).toHaveCount(0);
	await page.keyboard.press('Home');
	const firstRun = await heading.textContent();
	expect(firstRun).not.toBe(newestRun);
	await page.keyboard.press('ArrowRight');
	await expect(heading).not.toHaveText(firstRun!);
	await page.keyboard.press('End');
	await expect(heading).toHaveText(newestSelected);
	await expect(plot.locator('[data-trend-active]')).toHaveCount(2);
	await page.keyboard.press('ArrowLeft');
	await expect(heading).not.toHaveText(newestSelected);
	await page.keyboard.press('Escape');
	await expect(heading).toHaveText(newestRun!);
	await page.keyboard.press('ArrowLeft');
	await expect(heading).not.toHaveText(newestSelected);
	await page.keyboard.press('Escape');
	const axisStart = Number(await plot.locator('line[stroke="var(--chart-axis)"]').first().getAttribute('x1'));
	await plot.hover({ position: { x: axisStart, y: 80 } });
	await expect(heading).toHaveText(firstRun!);
	const tooltip = page.locator('[data-chart-tooltip="read-against-written"]');
	await expect(tooltip).toBeVisible();
	await expect(tooltip.locator('strong')).toHaveText(firstRun!);
	const stripFacts = await readout.locator('[data-readout-row]').evaluateAll((rows) => rows.map((row) => ({
		label: row.querySelector('.readout-label')!.textContent!.trim(),
		value: row.querySelector('.readout-value')?.textContent?.trim() ?? ''
	})));
	expect(await tooltip.locator('dl > div').evaluateAll((rows) => rows.map((row) => ({
		label: row.querySelector('dt')!.textContent!.trim(),
		value: row.querySelector('dd')?.textContent?.trim() ?? ''
	})))).toEqual(stripFacts);
	await page.screenshot({ path: test.info().outputPath('run-hover-wide-dark.png') });
	await plot.click({ position: { x: axisStart, y: 80 } });
	await expect(heading).toHaveText(firstRun!);
	await page.keyboard.press('Escape');
	await expect(page.locator('[data-chart-tooltip]')).toHaveCount(0);
	await expect(heading).toHaveText(newestRun!);
	await expect(readout).toContainText('Read (solid)');
	await expect(readout).toContainText('Written (dashed)');
	await expect(readout).toContainText('2026-08-20 UTC');
	await expect(readout).toContainText('Measured articles');
	await expect(readout).not.toContainText('Not recorded');
	await expect(tokens.getByRole('radio', { name: 'Run total', exact: true })).toBeChecked();
	const totals = await readout.textContent();
	const beforeMetric = [...nativeRequests];
	await tokens.locator('[data-token-measure="median"]').click();
	await expect(tokens.getByRole('radio', { name: 'Median per article', exact: true })).toBeChecked();
	await expect(tokens.locator('[data-token-unit]')).toContainText('Median tokens per article');
	await expect(heading).toHaveText(newestRun!);
	await expect(readout).not.toHaveText(totals!);
	await tokens.locator('[data-token-measure="total"]').click();
	await expect(tokens.getByRole('radio', { name: 'Run total', exact: true })).toBeChecked();
	await expect(readout).toHaveText(totals!);
	expect(nativeRequests).toEqual(beforeMetric);
	await tokens.screenshot({ path: test.info().outputPath('run-token-lines-wide.png') });
	const routeStart = await page.locator('.console-shell').evaluate((node) =>
		node.getBoundingClientRect().top + window.scrollY);
	await page.locator('[data-console-group-top]').last().click();
	await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThanOrEqual(routeStart);
	await tokens.scrollIntoViewIfNeeded();
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.locator('[data-console-top]').focus();
	await page.keyboard.press('Enter');
	await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
	await expect(page.locator('#console-route-title')).toBeFocused();
	await page.emulateMedia({ reducedMotion: 'no-preference' });

	const context = page.locator('[data-console-panel-id="context-headroom"]');
	const contextPlot = context.locator('svg[data-chart-name="summary-context"]');
	const contextReadout = context.locator('[data-readout="summary-context"]');
	const scale = context.getByRole('combobox', { name: 'Y-axis scale' });
	const contextMethod = context.locator('.panel-title-row').getByRole('button', { name: 'How to read prompt room' });
	await expect(contextMethod).toBeVisible();
	await expect(scale).toHaveValue('log');
	await expect(contextPlot).toHaveAccessibleName(/logarithmic axis/);
	await expect(context.getByText('Largest measured prompt share', { exact: true })).toBeVisible();
	await expect(contextPlot.locator('[data-series-line="Slot capacity"]')).toHaveAttribute('stroke-dasharray', '3 3');
	await expect(contextPlot.locator('[data-series-line="Slot capacity"]')).toHaveCSS('stroke-width', '1px');
	await expect(contextPlot.locator('[data-series-line="Prompt used (p90)"]')).toHaveAttribute('stroke', /^url\(#summary-context-trace-/);
	await expect(contextPlot.locator('[data-series-line="Room before reply"]')).toHaveAttribute('stroke', 'var(--chart-run-planned)');
	await expect(contextPlot.locator('[data-trend-dot]')).toHaveCount(0);
	await contextPlot.press('End');
	await expect(contextPlot.locator('[data-trend-active]')).toHaveCount(3);
	await expect(contextReadout).toContainText('Room left');
	await expect(contextReadout).toContainText('Used (p90)');
	await contextPlot.hover({ position: await contextPlot.evaluate((plot: SVGSVGElement) => {
		const guide = plot.querySelector('[data-date-series-guide]')!;
		const x = Number(guide.getAttribute('x1')) * plot.clientWidth / plot.viewBox.baseVal.width;
		return { x, y: plot.clientHeight / 2 };
	}) });
	const promptHover = page.locator('[data-chart-tooltip="summary-context"]');
	await expect(promptHover).toBeVisible();
	await expect(promptHover).toContainText('Prompt used (p90)');
	await expect(promptHover).toContainText('Slot capacity');
	await expect(promptHover).toContainText('% of slot');
	await expect(contextPlot.locator('[data-trend-active][data-series-point="Prompt used (p90)"]')).toHaveCount(1);
	const selectedReadings = await contextReadout.innerText();
	await scale.selectOption('linear');
	await expect(contextPlot).toHaveAccessibleName(/linear axis/);
	await contextPlot.press('End');
	await expect(contextReadout).toHaveText(selectedReadings, { useInnerText: true });
	await scale.selectOption('log');
	const phases = page.locator('[data-machine-phases]');
	await expect(phases.getByRole('heading', { name: 'Measured time by CPU and L3 cache' })).toBeVisible();
	await expect(phases.locator('[data-ranked-row]').first()).toBeVisible();
	for (const [series, phase] of [['Read', 'Prefill'], ['Written', 'Decode']]) {
		const stroke = await plot.locator(`[data-run-trace="${series}"]`).evaluate((trace) => getComputedStyle(trace).stroke);
		await expect(phases.locator(`.ranked-part[aria-label^="${phase}:"]`).first()).toHaveCSS('background-color', stroke);
	}
	const cost = page.locator('[data-console-panel-id="article-cost"]');
	await expect(cost.locator('[data-article-cost="processor"]')).toContainText('processor-seconds per article');
	await expect(cost.locator('[data-article-cost="model"]')).toContainText('returned item rows');
	await expect(cost.locator('[data-article-cost="memory"]')).toContainText('signed MiB per transition');
	await expect(context.locator('svg[data-chart-name="context-summary"]')).toHaveCount(0);
	await contextMethod.click();
	await context.getByRole('button', { name: 'Show token counts and cuts' }).click();
	await expect(context.locator('svg[data-chart-name="context-summary"]')).toBeVisible();
	await contextMethod.click();
	await context.getByRole('button', { name: 'Hide token counts and cuts' }).click();
	await context.screenshot({ path: test.info().outputPath('summary-context-wide.png') });
	const contextFits = () => contextPlot.evaluateAll((plots) =>
		plots.every((plot) => {
			const bounds = plot.getBoundingClientRect();
			const cell = plot.parentElement!.parentElement!.getBoundingClientRect();
			return bounds.left >= cell.left && bounds.right <= cell.right + 1;
		}));
	await expect.poll(contextFits).toBe(true);
	await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	const memory = page.locator('[data-console-panel-id="closest-to-memory"]');
	const memoryPlot = memory.locator('svg[data-chart-name="closest-to-memory"]');
	const memoryBar = memoryPlot.locator('[data-series-bar="Held RAM"]').first();
	await expect(memoryBar).toHaveCSS('fill', /^url\(/);
	await expect(memoryBar).toHaveClass(/round-stack-top/);
	await expect(memoryBar).toHaveAttribute('d', /Q/);
	const thermalStop = memoryPlot.locator('linearGradient stop').first();
	const darkThermal = await thermalStop.evaluate((mark) => getComputedStyle(mark).stopColor);
	await expect(memory.locator('[data-memory-limit]')).toHaveAttribute('data-memory-limit', '16');
	await expect(memory.locator('[data-readout-row="Min. available"]')).toContainText('GiB');
	const gap = await memoryBar.evaluate((bar) => {
		const mark = bar.closest('svg')!.querySelector(`[data-memory-capacity="${bar.getAttribute('data-series-day')}"]`)!;
		return (bar as SVGGraphicsElement).getBBox().y - Number(mark.getAttribute('y1'));
	});
	expect(gap).toBeGreaterThan(0);
	const reuse = page.locator('[data-console-panel-id="prompt-reuse"]');
	await expect(reuse.getByRole('heading', { level: 4 })).toHaveText(['Summary', 'Visual planning', 'Label', 'Summary-and-plan']);
	for (const call of ['label', 'summarize_and_plan']) {
		await expect(reuse.locator(`[data-chart-name="prompt-reuse-${call}"] text`).filter({ hasText: /^100%$/ }),
			`the ${call} call's cached-share axis carries a percent sign`).toHaveCount(1);
	}
	await expect(reuse.locator('[data-empty="prompt-reuse-visual_plan"]')).toContainText(
		'No visual planning call recorded both prompt and cached tokens in this window.');
	await page.setViewportSize({ width: 390, height: 844 });
	await page.evaluate(() => window.scrollTo(0, 0));
	await expect(page.getByText('Console menu', { exact: true })).toHaveCount(0);
	await expect(page.locator('[data-mobile-route-trigger]')).toBeVisible();
	await expect(page.locator('[data-mobile-window-trigger]')).toBeVisible();
	await expect(page.locator('[data-console-nav]')).toHaveCount(0);
	await page.getByRole('button', { name: 'Switch to the light theme' }).click();
	await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(236, 234, 228)');
	await expect(thermalStop).not.toHaveCSS('stop-color', darkThermal);
	await expect(page.locator('[data-console-topbar] [data-theme-toggle]')).toBeVisible();
	await page.screenshot({ path: test.info().outputPath('console-footer-narrow-light.png') });
	await page.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
	expect(await firstComparison.evaluate((node) => node.getBoundingClientRect().bottom)).toBeLessThan(844);
	await page.screenshot({ path: test.info().outputPath('hardware-narrow-light.png') });
	await history.screenshot({ path: test.info().outputPath('hardware-cache-narrow-light.png') });
	await tokens.screenshot({ path: test.info().outputPath('run-token-lines-narrow.png') });
	await expect.poll(contextFits).toBe(true);
	await context.screenshot({ path: test.info().outputPath('summary-context-narrow.png') });
	await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

	await expect(page.locator('[data-window-select]')).toHaveCount(0);
	await page.locator('[data-mobile-window-trigger]').click();
	await expect(page.locator('[data-mobile-window-popover]')).toBeVisible();
	await expect(page.locator('[data-window-control] [data-sliding-groove]')).toBeInViewport();
	await page.locator('[data-window-preset="7"]').click();
	await settled(page);
	await expect(page.locator('[data-mobile-window-popover]')).toHaveCount(0);
	await expect(page.locator('[data-mobile-window-trigger]')).toContainText('7D');
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-days', '7');
	await tokens.scrollIntoViewIfNeeded();
	await expect(page.locator('.console-toolbar')).toBeInViewport();
	expect((await page.locator('.console-toolbar').boundingBox())!.y).toBeCloseTo(0, 0);
	expect((await page.locator('.console-toolbar').boundingBox())!.height).toBeLessThanOrEqual(49);
	const dates = page.locator('[data-console-data-dates] > summary');
	await expect(dates).not.toBeInViewport();
	await expect(page.locator('[data-console-window-line]')).toHaveText('7 days (UTC)');
	await dates.scrollIntoViewIfNeeded();
	await dates.focus();
	await page.keyboard.press('Enter');
	await expect(page.locator('[data-console-data-dates]')).toHaveAttribute('open', '');
	await page.keyboard.press('Enter');
	await expect(page.locator('[data-console-data-dates]')).not.toHaveAttribute('open', '');
	await page.screenshot({ path: test.info().outputPath('console-sticky-narrow-light.png') });
	await page.locator('[data-console-top]').click();
	await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
	await page.locator('[data-mobile-route-trigger]').click();
	await expect(page.locator('[data-console-route-sheet]')).toBeVisible();
	await page.locator('[data-console-tab="pipelines"]').click();
	await expect(page.locator('[data-console-panels="pipelines"]')).toBeVisible();
	const slowest = page.locator('[data-console-panel-id="slowest-articles"]');
	await expect(slowest).toHaveCount(1);
	await slowest.scrollIntoViewIfNeeded();
	await expect(page.locator('[data-slowest-run]')).toBeVisible();
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-days', '7');
	const beforeHardwareReturn = [...nativeRequests];
	await page.locator('[data-mobile-route-trigger]').click();
	await expect(page.locator('[data-console-route-sheet]')).toBeVisible();
	await page.locator('[data-console-tab="machine"]').click();
	await settled(page);
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-days', '7');
	await expect(page).toHaveTitle(/Hardware/);
	expect(nativeRequests, 'returning to Hardware reuses the loaded native files').toEqual(beforeHardwareReturn);

	await tokens.scrollIntoViewIfNeeded();
	const before = Number(await plot.locator('line[stroke="var(--chart-grid)"]').first().getAttribute('x1'));
	const substitution = await page.addStyleTag({ content: await renderFrameCss({
		console_style: {
			colors: { light: { canvas: '#eef2ef' }, dark: { canvas: '#202522' } },
			typography: { small: { size_rem: 1, leading_rem: 1.25 } }
		}
	}) });
	await substitution.evaluate((node) => {
		if (!(node instanceof HTMLStyleElement)) throw new Error('The substituted stylesheet did not mount.');
		node.setAttribute('data-console-style-substitution', '');
	});
	await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(238, 242, 239)');
	await expect(plot.locator('text').first()).toHaveAttribute('font-size', '16');
	await expect(plot.locator('text').first()).toHaveCSS('font-size', '16px');
	await expect.poll(async () => Number(await plot.locator('line[stroke="var(--chart-grid)"]').first().getAttribute('x1'))).toBeGreaterThan(before);
	await page.locator('.wordmark').click();
	await expect(page.locator('[data-surface="operator"]')).toHaveCount(0);
	await expect(page.locator('[data-console-style-substitution]')).toHaveCount(1);
	await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(244, 246, 251)');
	await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f4f6fb');
	expect(privateRequests).toEqual([]);
	expect(errors).toEqual([]);
});

test('Hardware draws newer live item readings without moving the host or run-count window', async ({ context, page }, info) => {
	const root = info.outputPath('prompt-cache-live');
	const packed = '2026-08-20';
	const live = '2026-08-22';
	const gap = '2026-08-21';
	const rows = [
		{ date: live, label_kind: 'visual_plan', label_input_tokens: 100, label_cached_tokens: 0,
			summary_kind: 'summarize', summary_input_tokens: 200, summary_cached_tokens: 100 },
		{ date: live, label_kind: null, label_input_tokens: null, label_cached_tokens: null,
			summary_kind: 'summarize', summary_input_tokens: 200, summary_cached_tokens: 0 },
		{ date: live, label_kind: 'label', label_input_tokens: 100, label_cached_tokens: 80,
			summary_kind: 'summarize_and_plan', summary_input_tokens: 400, summary_cached_tokens: 200 }
	].map((row, index) => ({
		...row, run_id: `${live}-1`, item_id: `live-hardware-${index}`, source_id: 'test-source',
		attempt: 1, machine_job: 'work', machine_shard: 0, cpu_model: 'Test CPU',
		input_tokens: 300, cached_tokens: 50, output_tokens: 40, prefill_ms: 1000, decode_ms: 1000,
		item_total_ms: 2500, cpu_busy_pct: 50, item_index: index,
		item_ended_at: new Date(Date.parse(`${live}T01:00:00Z`) + index * 1000).toISOString(),
		n_ctx_configured: 2048, n_parallel: 1, truncation_cap_tokens: 1024,
		os_mem_total_bytes: 8 * 2 ** 30, os_mem_available_bytes: (4 - index) * 2 ** 30,
		os_mem_available_min_bytes: 2 * 2 ** 30, llama_rss_bytes: 2 * 2 ** 30
	}));
	await buildRows(root, 'item-health', [{ covers: live, rows }]);
	const [year, month, day] = live.split('-');
	const file = ['compact', 'item-health', 'daily', year, month, `${day}.parquet`];
	const original = await readFile(join(root, ...file));
	const replacementRoot = info.outputPath('prompt-cache-refreshed');
	await buildRows(replacementRoot, 'item-health', [{ covers: live, rows: rows.map((row, at) =>
		at < 2 ? { ...row, summary_cached_tokens: at === 0 ? 200 : 100 } : row) }]);
	const replacement = await readFile(join(replacementRoot, ...file));
	let bytes = original;
	let generated = `${live}T12:00:00Z`;
	let liveIndexReads = 0;
	await context.addInitScript(() => Object.defineProperty(globalThis, '__LIVE_BASE_URL__', {
		value: `${location.origin}/prompt-cache-fixture`
	}));
	await page.route('**/prompt-cache-fixture/state/live/index.json', (route) => {
		liveIndexReads++;
		const manifest: LiveIndex = {
			version: LIVE_INDEX_STAMP, generated_at_utc: generated, max_tail_days: 7,
			ledgers: { 'item-health': { compact_through: packed, days: [
				{ covers: live, rows: rows.length, bytes: bytes.length, file_sha256: createHash('sha256').update(bytes).digest('hex') }
			] } }
		};
		return route.fulfill({ json: manifest });
	});
	await page.route(`**/prompt-cache-fixture/state/live/item-health/${year}/${month}/${day}.parquet?*`,
		(route) => route.fulfill({ body: bytes }));

	await page.goto('/console/machine/');
	const memory = page.locator('[data-console-panel-id="memory-held"]');
	await memory.scrollIntoViewIfNeeded();
	const memoryPlot = memory.locator('svg[data-chart-name="memory-held"]');
	await expect(memoryPlot.locator(`[data-series-day="${live}"]`).first()).toBeVisible();
	await memoryPlot.press('End');
	await expect(memory.locator('[data-readout-row="Held RAM (unsplit)"]')).toContainText('6 GiB');
	await expect(memory.locator('[data-resident="model"]')).toContainText('2 GiB');
	await memoryPlot.hover({ position: await memoryPlot.evaluate((plot, date) => {
		const mark = plot.querySelector(`[data-series-day="${date}"]`) as SVGGraphicsElement;
		const box = mark.getBBox();
		return { x: box.x + box.width / 2, y: 30 };
	}, live) });
	await expect(page.locator('[data-chart-tooltip="memory-held"]')).toContainText('live-hardware-2');
	await page.locator('[data-window-preset="7"]').click();
	await expect(page.locator('[data-machine-end]')).toHaveAttribute('data-machine-end', packed);
	await expect(page.locator('[data-fleet-through]')).toHaveAttribute('data-fleet-through', packed);
	await expect(page.locator('[data-machine-count-standing]')).toHaveText('4 runs counted for 14 Aug 2026 - 20 Aug 2026 UTC.');
	await expect(page.locator('[data-panel-query="closest-to-memory"] [data-readout-row="Min. available"]')).toContainText('2 GiB');
	const promptPanel = page.locator('[data-panel-query="context-headroom"]');
	await promptPanel.locator('svg[data-chart-name="summary-context"]').press('End');
	await expect(promptPanel.locator('[data-readout="summary-context"]')).toContainText('1,648');
	await expect(promptPanel.locator('[data-prompt-meter-day]')).toHaveAttribute('data-prompt-meter-day', live);
	await expect(page.locator('[data-machine-phases]')).toContainText('L3 record unavailable');
	await expect(page.locator('[data-recording="machine-destroyed"]').filter({ hasText: live })).toHaveCount(0);
	const tokens = page.locator('[data-panel-query="read-against-written"]');
	await tokens.scrollIntoViewIfNeeded();
	await tokens.locator('svg[data-chart-type="runSeries"]').press('End');
	await expect(tokens.locator(`[data-run-marker="Read"][data-run-id="${live}-1"]`)).toHaveAttribute('data-run-value', '900');
	await expect(tokens.locator('[data-readout]')).toContainText('Unassessed: the fixed history contains lost days or unread files.');
	await expect(tokens.locator('[data-token-warning]')).toHaveCount(0);
	const reuse = page.locator('[data-console-panel-id="prompt-reuse"]');
	await expect(reuse.locator('[data-prompt-reuse-partial]')).toHaveText(
		'Partial record. See Data sources for coverage.');
	await expect(reuse.locator(`[data-series-day="${gap}"]`)).toHaveCount(0);
	const summary = reuse.locator('[data-readout="prompt-reuse-summarize"]');
	const visual = reuse.locator('[data-readout="prompt-reuse-visual_plan"]');
	await expect(summary.locator('[data-readout-row="Cached"]')).toContainText('25%');
	await expect(visual.locator('[data-readout-row="Cached"]')).toContainText('0%');
	await expect(visual.locator('[data-readout-row="Articles"] .readout-value')).toHaveText('1');
	await expect(reuse.locator('[data-readout="prompt-reuse-label"] [data-readout-row="Cached"]')).toContainText('80%');
	await expect(reuse.locator('[data-readout="prompt-reuse-summarize_and_plan"] [data-readout-row="Cached"]')).toContainText('50%');
	const plot = reuse.locator('[data-chart-name="prompt-reuse-summarize"]');
	await plot.press('End');
	await plot.press('ArrowLeft');
	await expect(summary).toContainText('Evidence unavailable.');
	await expect(summary.locator('[data-readout-day]')).toHaveText('21 Aug 2026');

	const dates = page.locator('.console-route-content + [data-console-data-dates]');
	await dates.locator('summary').press('Enter');
	await expect(dates.locator('[data-source-kind="live"]')).toHaveText('Live snapshot: 22 Aug 2026 UTC (item-health).');
	await expect(dates.locator('[data-source-status]')).toContainText('item-health: Live snapshot unavailable for 21 Aug 2026 UTC');
	await expect(dates.locator('[data-live-snapshot]')).toHaveAttribute('datetime', generated);
	const before = liveIndexReads;
	generated = `${live}T12:00:30Z`;
	bytes = replacement;
	const refresh = dates.getByRole('button', { name: 'Refresh live telemetry', exact: true });
	await refresh.press('Enter');
	await expect(dates.locator('[data-live-snapshot]')).toHaveAttribute('datetime', generated);
	await expect(dates.locator('[data-live-snapshot]')).toHaveText('22 Aug 2026, 12:00:30 UTC');
	await expect(page.locator('[data-window-control]')).toHaveAttribute('data-window-days', '7');
	await plot.press('End');
	await expect(summary.locator('[data-readout-row="Cached"]')).toContainText('75%');
	expect(liveIndexReads).toBe(before + 1);
});

test('a failed host index alone is retried while successful article and count files stay held', async ({ page }) => {
	const successfulRequests: string[] = [];
	page.on('request', (request) => {
		if (/\/state\/(?:compact|raw)\/(?:item-health|run-shards)\//.test(request.url())) {
			successfulRequests.push(request.url());
		}
	});
	await page.route(/\/state\/compact\/host-fingerprint\/index\/[^/]+\.json/,
		(route) => route.abort('failed'));
	await page.goto('/console/machine/');
	await expect(page.locator('[data-console-panels="machine"]')).toHaveAttribute('data-route-state', 'unreachable');
	await page.locator('[data-panel-query="memory-held"]').scrollIntoViewIfNeeded();
	await expect(page.locator('[data-panel-query="memory-held"]')).toHaveAttribute('data-machine-panel-state', 'ok');
	await page.locator('[data-console-panel-id="article-cost"]').scrollIntoViewIfNeeded();
	await expect(page.locator('[data-article-cost="processor"]')).toContainText('Host counts are unavailable.');
	const modelRange = page.locator('[data-article-cost="model"] [data-article-cost-value]');
	await expect(modelRange).toBeVisible();
	const readyModel = await modelRange.textContent();
	await expect(page.locator('[data-console-retry]')).toBeVisible();
	const before = [...successfulRequests];
	expect(before.some((url) => url.includes('/run-shards/') && new URL(url).pathname.endsWith('.parquet'))).toBe(true);
	expect(before.some((url) => url.includes('/item-health/') && new URL(url).pathname.endsWith('.parquet'))).toBe(true);
	await page.unroute(/\/state\/compact\/host-fingerprint\/index\/[^/]+\.json/);
	await page.locator('[data-console-retry]').click();
	await expect(modelRange).toHaveText(readyModel!);
	await settled(page);
	await expect(page.locator('[data-fleet-shape]')).toHaveCount(1);
	expect(successfulRequests).toEqual(before);
	await expect(page.locator('[data-console-retry]')).toHaveCount(0);
});

test('a failed run-count index alone offers the same retry, and the run count follows it', async ({ page }) => {
	const countIndex = /\/state\/compact\/run-shards\/index\/[^/]+\.json/;
	await page.route(countIndex, (route) => route.abort('failed'));
	await page.goto('/console/machine/');
	await expect(page.locator('[data-console-panels="machine"]')).toHaveAttribute('data-route-state', 'unreachable');
	await page.locator('[data-panel-query="memory-held"]').scrollIntoViewIfNeeded();
	await expect(page.locator('[data-panel-query="memory-held"]')).toHaveAttribute('data-machine-panel-state', 'ok');
	await expect(page.locator('[data-console-standing]'), 'the line names a part of the record and claims no blank panel')
		.toContainText('1 part of the record did not arrive.');
	await expect(page.locator('[data-machine-count-standing]')).toHaveText('Run count unavailable for the selected dates.');
	await expect(page.locator('[data-machine-run-count]')).toHaveCount(0);
	await page.unroute(countIndex);
	await page.locator('[data-console-retry]').click();
	await settled(page);
	await expect(page.locator('[data-machine-run-count]')).toHaveCount(1);
	await expect(page.locator('[data-console-retry]')).toHaveCount(0);
});

test('an unpublished serving ledger leaves the host count, legacy speed and article panels', async ({ page }) => {
	const taskIndex = /\/state\/compact\/task-performance\/index\/[^/]+\.json/;
	const missing = page.waitForResponse((response) =>
		taskIndex.test(response.url()) && response.status() === 404);
	await page.route(taskIndex, (route) => route.fulfill({ status: 404 }));
	await page.goto('/console/machine/');
	await missing;
	await settled(page);
	await expect(page.locator('[data-source-kind="staged"][data-range-to="2026-08-20"]').first()).toBeAttached();
	await expect(page.locator('[data-source-kind="staged"]').filter({ hasText: 'task-performance' })).toHaveCount(0);
	await page.locator('[data-panel-query="article-cost"]').scrollIntoViewIfNeeded();
	await expect(page.locator('[data-panel-query="article-cost"]')).toHaveAttribute('data-machine-panel-state', 'ok');
	await page.locator('[data-fleet-square]').last().click();
	const newest = page.locator('[data-fleet-jobs="2026-08-20"]');
	await expect(newest.locator('[data-fleet-job]')).toHaveCount(8);
	await expect(newest.getByRole('row').filter({ hasText: 'digest/work' }).locator('.speed span:last-child'))
		.toHaveText('Speed not recorded');
	await expect(newest.getByRole('row').filter({ hasText: 'council/judge-content-similarity-judge' })
		.locator('.council-speed')).toContainText('Serving record not published.');
});

test('unpublished native indexes keep a named absence, not a lost record or invented drawing', async ({ page }) => {
	await page.route(/\/state\/compact\/(?:host-fingerprint|item-health|run-shards)\/index\/[^/]+\.json/,
		(route) => route.fulfill({ status: 404, body: '' }));
	await page.goto('/console/machine/');
	await expect(page.locator('[data-console-panels="machine"]')).toHaveAttribute('data-route-state', 'missing');
	await expect(page.locator('[data-panel-query][data-machine-panel-state="missing"]')).toHaveCount(PANELS.length);
	await expect(page.locator('[data-panel-query="slower-machines"]')).toContainText('Not published yet.');
	await expect(page.locator('[data-machine-refused], [data-recording="machine-destroyed"]')).toHaveCount(0);
	await expect(page.locator('[data-console-retry]')).toHaveCount(0);
	await expect(page.locator('[data-console-data-dates] [data-source-kind]')).toHaveCount(0);
	await expect(page.locator('#console-route-title')).toHaveText('Hardware');
	await expect(page.locator('[data-console-nav]')).toBeVisible();
	await page.locator('[data-panel-query="slower-machines"]').hover();
	await expect(page.locator('[data-chart-tooltip]')).toHaveCount(0);
});

test('actual prerendered Hardware contains words and reserved frames, never ledger values', async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	try {
		const page = await context.newPage();
		const response = await page.goto('/console/machine/');
		expect(response?.status()).toBe(200);
		await expect(page.locator('[data-console-panel-id]')).toHaveCount(PANELS.length);
		await expect(page.locator('[data-console-panel-id] > header').getByRole('heading', { level: 3 })).toHaveCount(PANELS.length);
		await expect(page.locator('[data-panel-query][data-machine-panel-state="loading"]')).toHaveCount(PANELS.length);
		await expect(page.locator('[data-panel-query] [data-reserved-frame]')).toHaveCount(PANELS.length);
		await expect(page.locator('[data-panel-query] svg rect:not([data-reserved-ground]), [data-panel-query] svg path')).toHaveCount(0);
		await expect(page.locator('[data-console-standing]')).toHaveText('Loading chart data.');
		const dates = page.locator('.console-route-content + [data-console-data-dates]');
		await dates.locator('summary').press('Enter');
		await expect(dates.locator('[data-source-status]')).toHaveText('No source dates available.');
		await expect(dates.locator('button')).toHaveCount(0);
		await expect(page.locator('[data-machine-refused], [data-cost-figures], [data-fleet-job]')).toHaveCount(0);
		const html = await response!.text();
		expect(html).not.toMatch(/machineCounters:|machineRuns:|runShards:|RunManifest|RunPlan/);
	} finally {
		await context.close();
	}
});
