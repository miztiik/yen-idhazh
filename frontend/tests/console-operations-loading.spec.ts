/** Do the real Operations reads keep their own space, readiness and retries? */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Locator, Route } from '@playwright/test';
import { expect, test } from './support/door-page';
import { buildRows, compactIndex, daysBefore, type BuiltRowsDay } from './support/ledger-lifecycle';
import { COMPACT_PERIODS } from '../src/lib/data/compact-index';
import { LIVE_INDEX_STAMP, type LiveIndex } from '../src/lib/data/live-index';

const DAY = '2026-09-28';
const RUN = `${DAY}-1`;
const hostMonth = 'host-fingerprint/monthly/2026/08.parquet';
const host = resolve('..', 'tests', 'fixtures', 'ledger-door', 'state', 'compact', 'host-fingerprint');
const reports = ['council-run-records', 'gardener'] as const;
const dayPath = (day: string) => `${day.replaceAll('-', '/')}.parquet`;
const pathFor = (ledger: string, day = DAY) => `${ledger}/daily/${dayPath(day)}`;

function councilPrepare(date: string, executionDay = date) {
	return {
		date, run_id: `${executionDay}-1`, attempt: 1, judge_id: 'example-judge', started_at: `${executionDay}T09:00:00Z`,
		evaluation_step: 'select_judge_work', work_part_index: null, work_part_count: 1, outcome: 'completed'
	};
}

function gardenerReport(date: string) {
	return {
		date, run_id: `${date}-1`, attempt: 1, job: 'run-tasks', shard: 0, task: 'compact-gardener',
		work_ended_at: `${date}T08:00:00Z`, duration_ms: 125, dry_run: false, selected: 0, deleted: 0, bytes_freed: 0,
		stopped_because: 'deferred', fault: 'packed-file-unreadable', resume_from: null, candidates_seen: 1,
		handled_through: null, recovered: '[]'
	};
}

function hold() {
	let release!: () => void;
	const promise = new Promise<void>((ready) => { release = ready; });
	return { promise, release };
}

function footer(ledger: string) {
	return {
		envelope_version: DAY, tier: 'compact', ledger, period: 'daily', covers: DAY, run_id: RUN, attempt: '1',
		job: 'run-tasks', shard: '0', producer: 'gardener.tasks.compaction', written_at_ms: String(Date.parse(`${DAY}T06:00:00Z`))
	};
}

function servePack(route: Route, bytes: Buffer) {
	const headers: Record<string, string> = { 'accept-ranges': 'bytes' };
	const range = route.request().headers().range;
	if (range === undefined) {
		return route.fulfill({ status: 200, headers: { ...headers, 'content-length': String(bytes.length) },
			body: route.request().method() === 'HEAD' ? undefined : bytes });
	}
	const parsed = /^bytes=(\d*)-(\d*)$/.exec(range);
	if (parsed === null) throw new Error(`Unexpected pack byte range: ${range}`);
	const start = parsed[1] === '' ? Math.max(0, bytes.length - Number(parsed[2])) : Number(parsed[1]);
	const end = parsed[1] === '' || parsed[2] === '' ? bytes.length - 1 : Math.min(bytes.length - 1, Number(parsed[2]));
	return route.fulfill({ status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${bytes.length}`,
		'content-length': String(end - start + 1) }, body: bytes.subarray(start, end + 1) });
}

function blockPaints(plot: Locator, tone: string) {
	return plot.locator(`[data-block-tone="${tone}"]`).evaluateAll((marks) => marks.map((mark) => {
		const fill = mark.getAttribute('fill');
		const ref = /^url\(#([^)]+)\)$/.exec(fill ?? '')?.[1];
		if (ref !== undefined) {
			const pattern = mark.ownerDocument.getElementById(ref);
			return [
				pattern?.hasAttribute('patternTransform') ? 'stripe-diagonal' : 'stripe-vertical',
				pattern?.querySelector('rect')?.getAttribute('fill')
			];
		}
		return fill === 'none' ? ['outline', mark.getAttribute('stroke')] : ['solid', fill];
	}));
}

test('slow pack and report reads leave ready evidence visible and reuse settled windows', async ({ page }, info) => {
	await page.addInitScript(() => Object.defineProperty(globalThis, '__ARCHIVE_BASE_URL__', { value: '' }));
	const root = info.outputPath('operations-inputs');
	const prepare = councilPrepare(DAY);
	await buildRows(root, 'council-run-records', [{ covers: DAY, footer: footer('council-run-records'), rows: [
		prepare, { ...prepare, evaluation_step: 'evaluate_work_part', work_part_index: 0, outcome: 'failed' },
		{ ...prepare, evaluation_step: 'combine_judge_results' }
	]}]);
	const stopped = gardenerReport(DAY);
	const finished = { ...stopped, run_id: `${DAY}-2`, work_ended_at: `${DAY}T08:30:00Z`,
		stopped_because: 'exhausted', fault: null, selected: 1, deleted: 1 };
	await buildRows(root, 'gardener', [{ covers: DAY, footer: footer('gardener'), rows: [stopped, finished] }]);
	const inputs = await Promise.all(reports.map(async (ledger) => ({
		ledger,
		index: await readFile(join(root, 'compact', ledger, 'index', 'daily.json'), 'utf8'),
		pack: await readFile(join(root, 'compact', ledger, 'daily', ...DAY.split('-').slice(0, 2), `${DAY.slice(-2)}.parquet`))
	})));
	const hostIndex = await readFile(join(host, 'index', 'monthly.json'), 'utf8');
	const hostPack = await readFile(join(host, 'monthly', '2026', '08.parquet'));
	const packPlan = hold(), monthly = hold(), task = hold(), council = hold();
	let councilAvailable = false;
	let packRequests = 0;
	let dailyRangeFooterReads = 0;
	let monthlyPackReads = 0;
	await page.route((url) => url.pathname.includes('/state/compact/'), async (route) => {
		const url = new URL(route.request().url());
		const relative = url.pathname.split('/state/compact/')[1];
		const indexed = /\/index\/(daily|monthly|yearly)\.json$/.exec(relative);
		if (indexed !== null) {
			const period = COMPACT_PERIODS.find((value) => value === indexed[1])!;
			const ledger = relative.slice(0, indexed.index).split('/').at(-1)!;
			const input = inputs.find((one) => one.ledger === ledger);
			if (period === 'monthly' && ledger === 'host-fingerprint') await packPlan.promise;
			const body = period === 'daily' && input ? input.index : period === 'monthly' && ledger === 'host-fingerprint'
				? hostIndex : JSON.stringify(compactIndex(ledger, period, []));
			return route.fulfill({ contentType: 'application/json', body });
		}
		if (relative === hostMonth) {
			packRequests++;
			monthlyPackReads++;
			await monthly.promise;
			return servePack(route, hostPack);
		}
		const input = inputs.find((one) => pathFor(one.ledger) === relative);
		if (input === undefined) return route.fallback();
		if (url.searchParams.has('read')) dailyRangeFooterReads++;
		packRequests++;
		await (input.ledger !== 'gardener' ? council.promise : task.promise);
		return input.ledger === 'council-run-records' && !councilAvailable
			? route.fulfill({ status: 503 }) : servePack(route, input.pack);
	});

	await page.clock.setFixedTime(`${DAY}T12:00:00Z`);
	await page.emulateMedia({ reducedMotion: 'reduce' });
	const shell = await (await page.request.get('/console/operations/')).text();
	for (const panel of ['council-activity', 'gardener-writes']) {
		expect(shell).not.toContain(`data-chart-name="${panel}"`);
	}
	await page.goto('/console/operations/', { waitUntil: 'domcontentloaded' });
	await expect(page.locator('[data-route-tab="publication"]')).toHaveAttribute('aria-selected', 'true');
	await expect(page.locator('[data-console-active-tab]')).toHaveText('Pages & Live');
	expect(packRequests).toBe(0);

	await page.locator('[data-route-tab="council"]').click();
	await expect(page).toHaveURL(/\/console\/operations\/council\/$/);
	await expect(page.locator('[data-console-active-tab]')).toHaveText('Council');
	const pending = page.locator('[data-gardener-pending]');
	const councilReserved = page.locator('[data-reserved="council-activity"]');
	const reserved = page.locator('[data-reserved="gardener-writes"]');
	const overview = page.locator('[data-chart-name="council-activity"]');
	const receipt = page.locator('[data-monthly-write]');
	const standing = page.locator('[data-console-panels="operations"]');
	await expect(councilReserved).toContainText('Loading chart data');
	await expect(reserved).toHaveCount(0);
	await expect(standing).toHaveAttribute('data-shimmer', 'on');
	await expect(councilReserved).toHaveCSS('background-image', 'none');

	council.release();
	const retry = page.getByRole('button', { name: 'Fetch the record again' });
	await expect(retry).toBeVisible();
	councilAvailable = true;
	await retry.click();
	await expect(overview).toBeVisible();
	const councilHeading = page.getByRole('heading', { name: 'LLM Council', exact: true });
	await expect(councilHeading).toBeVisible();
	const councilGlyph = councilHeading.locator('svg[aria-hidden="true"]');
	await expect(councilGlyph).toBeVisible();
	await expect(councilGlyph.locator('circle')).toHaveCount(3);
	const completed = overview.locator('[data-tile-state="reported"]');
	await expect(completed).toHaveCount(2);
	await expect(page.getByRole('heading', { name: 'Content Similarity Judge', exact: true })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Model Guardrails Judge', exact: true })).toBeVisible();
	const completedPaint = await completed.first().evaluate((tile) => getComputedStyle(tile).backgroundColor);
	await expect(completed.last()).toHaveCSS('background-color', completedPaint);
	const reading = page.locator('[data-readout="council-activity"]');
	for (const step of ['Prepare work', 'Combine results']) {
		await expect(reading.locator(`[data-readout-row="${step}"] .readout-swatch`)).toHaveCSS('background-color', completedPaint);
	}
	await expect(overview.locator('[data-tile-state="failed"]')).toBeVisible();
	await expect(overview.locator('[data-tile-state="written"]')).toHaveCount(0);
	await expect(page.getByRole('region', { name: 'Work reported by Example Judge' })).toBeVisible();

	await page.locator('[data-route-tab="gardener"]').click();
	await expect(page).toHaveURL(/\/console\/operations\/gardener\/$/);
	await expect(page.locator('[data-console-active-tab]')).toHaveText('Gardener');
	const gardenerPanel = page.locator('[data-console-panel-id="gardener-activity"]');
	await expect(gardenerPanel).toHaveAttribute('data-panel-loading', 'true');
	await expect(gardenerPanel.locator('[data-horizon-beam]')).toHaveCount(1);
	await expect(pending).toContainText('monthly pack check');
	await expect(reserved).toContainText('Loading chart data');
	await expect(reserved).toHaveCSS('background-image', 'none');

	packPlan.release();
	await expect(pending).toContainText('task reports');
	await expect(pending).not.toContainText('yearly pack check');
	await expect(reserved).toBeVisible();
	monthly.release();
	await expect(receipt).toContainText('Monthly');
	await expect(receipt).toContainText('28 September 2026');
	await expect(pending).toContainText('task reports');
	await expect(gardenerPanel).toHaveAttribute('data-panel-loading', 'true');
	await expect(gardenerPanel.locator('[data-horizon-beam]')).toHaveCount(1);
	const receiptTopWhilePending = await receipt.evaluate((node) => Math.round(node.getBoundingClientRect().top + window.scrollY));
	task.release();
	await expect(standing).not.toHaveAttribute('data-route-state', 'loading');
	await expect(gardenerPanel).not.toHaveAttribute('data-panel-loading', 'true');
	await expect(gardenerPanel.locator('.panel-head > .panel-actions [data-panel-refresh]')).toBeVisible();
	expect(dailyRangeFooterReads).toBe(0);
	const monthlyBeforeWiden = monthlyPackReads;
	await page.locator('[data-window-preset="30"]').click();
	await expect(page.locator('[data-chart-name="gardener-writes"] [data-shard-day]')).toHaveCount(30);
	expect(monthlyPackReads).toBe(monthlyBeforeWiden);
	await page.locator('[data-window-preset="14"]').click();
	await expect(page.locator('[data-chart-name="gardener-writes"] [data-shard-day]')).toHaveCount(14);
	const receiptTopSettled = await receipt.evaluate((node) => Math.round(node.getBoundingClientRect().top + window.scrollY));
	expect(receiptTopSettled, 'Gardener SteadySlot prevents vertical shift when status clears').toBe(receiptTopWhilePending);
	await expect(page.locator('[data-chart-name="gardener-writes"] [data-tile-state="deferred"]')).toBeVisible();
	await expect(page.locator('[data-chart-name="gardener-writes"] [data-shard-day]')).toHaveCount(14);
	const dayAttempts = gardenerPanel.locator(`[data-shard-day="${DAY}"] [data-gardener-attempt]`);
	const dayReceipt = gardenerPanel.locator('[data-gardener-receipt]');
	await expect(dayAttempts).toHaveCount(2);
	await dayAttempts.first().hover();
	await expect(dayReceipt.locator('[data-inspected-attempt]')).toHaveAttribute('data-inspected-attempt', `${DAY}-1/1`);
	const receiptHeight = await dayReceipt.evaluate((node) => node.getBoundingClientRect().height);
	await dayAttempts.last().hover();
	await expect(dayReceipt.locator('[data-inspected-attempt]')).toHaveAttribute('data-inspected-attempt', `${DAY}-2/1`);
	await expect(dayReceipt.locator('[data-task-outcome="complete"]')).toContainText('125 ms');
	await expect(dayReceipt.locator('[data-task-outcome="complete"]')).toContainText('1 removed');
	expect(await dayReceipt.evaluate((node) => node.getBoundingClientRect().height)).toBe(receiptHeight);
	const help = page.locator('button[aria-label="About Limit reached"]');
	await expect(help).toBeVisible();
	await help.press('Enter');
	await expect(page.getByText('The task hit its work limit with work still to do.')).toBeVisible();
	const layoutGeometry = await gardenerPanel.evaluate((root) => {
		const openPop = root.querySelector('aside:popover-open') as HTMLElement | null;
		const legend = root.querySelector('.legend-row')?.getBoundingClientRect();
		const receiptBox = root.querySelector('[data-gardener-receipt]')?.getBoundingClientRect();
		const line = root.querySelector('.task-report .event-title-line');
		const mark = line?.querySelector('[data-gardener-mark]')?.getBoundingClientRect();
		const strong = line?.querySelector('strong')?.getBoundingClientRect();
		return {
			popWhiteSpace: openPop ? getComputedStyle(openPop).whiteSpace : null,
			popOverflowX: openPop ? openPop.scrollWidth - openPop.clientWidth : 999,
			legendToReceiptGap: legend && receiptBox ? receiptBox.top - legend.bottom : 0,
			markCenterDelta: mark && strong
				? Math.abs((mark.top + mark.bottom) / 2 - (strong.top + strong.bottom) / 2)
				: 999
		};
	});
	expect(layoutGeometry.popWhiteSpace).toBe('normal');
	expect(layoutGeometry.popOverflowX).toBeLessThanOrEqual(1);
	expect(layoutGeometry.legendToReceiptGap).toBeGreaterThanOrEqual(8);
	expect(layoutGeometry.markCenterDelta).toBeLessThanOrEqual(1.5);
	const deferredHelp = page.locator('button[aria-label="About Deferred"]');
	await deferredHelp.click();
	await expect(page.getByText('A prerequisite blocked the work. This is not a failure.')).toBeVisible();
	await expect(page.getByText('The task hit its work limit with work still to do.')).toBeHidden();
	const recoveryHelp = page.locator('button[aria-label="About Recovery"]');
	await recoveryHelp.click();
	await expect(page.getByText('A prerequisite blocked the work. This is not a failure.')).toBeHidden();
	await expect(page.getByText('The task recorded or handled an exception and continued. It may not have fixed the problem.')).toBeVisible();
	await page.keyboard.press('Escape');
	const dayCount = gardenerPanel.locator(`[data-gardener-count="${DAY}"]`);
	await dayCount.hover();
	const hoverTip = page.locator('[data-chart-tooltip="gardener-writes"]');
	await expect(hoverTip).toBeVisible();
	await page.mouse.move(8, 8);
	await expect(hoverTip).toBeHidden();
	await dayCount.click();
	await expect(gardenerPanel.locator('[data-pin-chip]')).toBeVisible();
	await gardenerPanel.locator('[data-pin-chip]').click();
	await expect(gardenerPanel.locator('[data-pin-chip]')).toHaveCount(0);
	await expect(pending).toHaveCount(0);
	const dates = page.locator('[data-console-data-dates]');
	const reportsRead = dates.locator(`[data-source-kind="staged"][data-range-to="${DAY}"]`);
	await expect(reportsRead).toHaveCount(1);
	await expect(reportsRead).toContainText('Gardener task reports, Verified pack writes');

	await page.getByRole('link', { name: 'Pipelines', exact: true }).click();
	await expect(page.locator('[data-console-route="pipelines"]')).toBeVisible();
	const before = packRequests;
	const painted = await page.evaluateHandle(() => {
		let running = true;
		const busyPaint = new Set<string>();
		function sample() {
			for (const node of document.querySelectorAll(
				'[data-console-panels="operations"] :is([aria-busy="true"], [data-console-standing], [data-gardener-pending])'
			)) {
				const message = node.textContent?.trim();
				if (message?.includes('Loading chart data') && node.getClientRects().length > 0) busyPaint.add(message);
			}
			if (running) requestAnimationFrame(sample);
		}
		requestAnimationFrame(sample);
		return { finish() { running = false; return [...busyPaint]; } };
	});
	await page.getByRole('link', { name: 'Operations', exact: true }).click();
	await page.locator('[data-route-tab="gardener"]').click();
	await expect(receipt).toBeVisible();
	await expect(standing).not.toHaveAttribute('data-route-state', 'loading');
	expect(await painted.evaluate((watch) => watch.finish())).toEqual([]);
	await painted.dispose();
	expect(packRequests).toBe(before);
	await dates.locator('summary').click();
	await dates.getByRole('button', { name: 'Refresh telemetry' }).click();
	await expect.poll(() => packRequests).toBeGreaterThan(before);
	await expect(standing).not.toHaveAttribute('data-route-state', 'loading');
	await expect(reportsRead).toContainText('Gardener task reports, Verified pack writes');
});

test('live Operations reports use execution days without making a pack receipt', async ({ context, page }, info) => {
	const root = info.outputPath('live-operations');
	const earlier = daysBefore(DAY, 1);
	const generated = `${DAY}T12:00:00Z`;
	const workflow = { date: DAY, workflow_run_id: 1, workflow_run_attempt: 1, trigger_event: 'workflow_dispatch' };
	const deploy = {
		...workflow, recorded_at_utc: `${DAY}T07:00:00Z`, publish_decided: true, decision_reason: 'manual_dispatch',
		outcome: 'deployed', decide_conclusion: 'success', build_conclusion: 'success', deploy_conclusion: 'success',
		site_bytes: 100, site_files: 1
	};
	const pack = {
		...workflow, recorded_at_utc: `${DAY}T11:00:00Z`, status: 'pushed', consented_ledger_count: 4,
		ledgers_packed: 1, ledgers_changed: 1, set_aside_count: 0, failed_ledger_count: 0
	};
	const inputs: Record<string, readonly BuiltRowsDay[]> = {
		'council-run-records': [
			{ covers: earlier, rows: [councilPrepare(earlier, DAY), { ...councilPrepare(earlier), outcome: 'failed' }] },
			{ covers: DAY, rows: [{ ...councilPrepare(DAY), evaluation_step: 'combine_judge_results' }] }
		],
		gardener: [{ covers: DAY, rows: [gardenerReport(DAY)] }],
		'pages-publications': [{ covers: DAY, rows: [
			deploy,
			{ ...deploy, workflow_run_id: 2, publish_decided: false, decision_reason: 'same_as_deployed',
				outcome: 'skipped_by_decide', build_conclusion: 'skipped', deploy_conclusion: 'skipped', site_bytes: null, site_files: null },
			{ ...deploy, workflow_run_id: 3, outcome: 'cancelled', deploy_conclusion: 'cancelled' },
			{ ...deploy, workflow_run_id: 4, outcome: 'deploy_failed', deploy_conclusion: 'failure' }
		]}],
		'live-telemetry-runs': [{ covers: DAY, rows: [
			pack,
			{ ...pack, workflow_run_id: 2, recorded_at_utc: `${DAY}T11:01:00Z`, ledgers_packed: 4, ledgers_changed: 2 },
			{ ...pack, workflow_run_id: 3, status: 'unchanged', ledgers_packed: 4, ledgers_changed: 0 },
			{ ...pack, workflow_run_id: 4, status: 'partial_failure', ledgers_packed: 2, set_aside_count: 1 },
			{ ...pack, workflow_run_id: 5, status: 'failed', ledgers_packed: 0, ledgers_changed: 0 },
			{ ...pack, workflow_run_id: 6, status: 'cancelled', ledgers_packed: 0, ledgers_changed: 0 }
		]}]
	};
	const manifest: LiveIndex = { version: LIVE_INDEX_STAMP, generated_at_utc: generated, max_tail_days: 7, ledgers: {} };
	const liveFiles = new Map<string, Buffer>();
	for (const [ledger, days] of Object.entries(inputs)) {
		await buildRows(root, ledger, days);
		manifest.ledgers[ledger] = {
			compact_through: ledger === 'gardener' ? earlier : null,
			days: await Promise.all(days.map(async ({ covers, rows }) => {
				const bytes = await readFile(join(root, 'compact', ...pathFor(ledger, covers).split('/')));
				liveFiles.set(`${ledger}/${dayPath(covers)}`, bytes);
				return { covers, rows: rows.length, bytes: bytes.length, file_sha256: createHash('sha256').update(bytes).digest('hex') };
			}))
		};
	}
	await buildRows(root, 'gardener', [{
		covers: earlier, rows: [{ ...gardenerReport(earlier), stopped_because: 'exhausted', fault: null }]
	}]);
	const stagedPack = await readFile(join(root, 'compact', ...pathFor('gardener', earlier).split('/')));
	let packedReads = 0;
	await page.route((url) => url.pathname.includes('/state/compact/'), (route) => {
		const relative = new URL(route.request().url()).pathname.split('/state/compact/')[1];
		const indexed = /^(.*)\/index\/(daily|monthly|yearly)\.json$/.exec(relative);
		if (indexed !== null) {
			const [, ledger, grain] = indexed;
			const period = COMPACT_PERIODS.find((value) => value === grain)!;
			const entries = ledger === 'gardener' && period === 'daily'
				? [{ covers: earlier, rows: 1, bytes: stagedPack.length }] : [];
			return route.fulfill({ json: compactIndex(ledger, period, entries) });
		}
		if (relative === pathFor('gardener', earlier)) {
			packedReads++;
			return servePack(route, stagedPack);
		}
		return route.fallback();
	});

	await context.addInitScript(() => {
		Object.defineProperty(globalThis, '__ARCHIVE_BASE_URL__', { value: '' });
		Object.defineProperty(globalThis, '__LIVE_BASE_URL__', { value: `${location.origin}/operations-fixture` });
	});
	const failedPath = `council-run-records/${dayPath(DAY)}`;
	const liveAttempts: string[] = [];
	let indexReads = 0;
	let indexUnreadable = false;
	let councilAvailable = false;
	await page.route('**/operations-fixture/state/live/**', (route) => {
		const relative = new URL(route.request().url()).pathname.split('/state/live/')[1];
		if (relative === 'index.json') {
			indexReads++;
			return indexUnreadable ? route.fulfill({ body: 'not JSON' }) : route.fulfill({ json: manifest });
		}
		liveAttempts.push(relative);
		if (relative === failedPath && !councilAvailable) return route.fulfill({ status: 503 });
		const bytes = liveFiles.get(relative);
		if (bytes === undefined) throw new Error(`Unexpected live request: ${relative}`);
		return route.fulfill({ body: bytes });
	});

	await page.clock.setFixedTime(generated);
	await page.goto('/console/operations/');
	await page.locator('[data-window-preset="1"]').click();
	const pages = page.locator('[data-pages-totals]');
	const liveRuns = page.locator('[data-live-totals]');
	await expect(pages).toContainText('1 deployed / 4 runs');
	await expect(liveRuns).toContainText('2 packed / 6 runs');
	const pagesPlot = page.locator('svg[data-chart-name="pages-publication"]');
	const livePlot = page.locator('svg[data-chart-name="live-telemetry"]');
	for (const [pagesTone, liveTone, count, pattern, paint] of [
		['deployed', 'packed', 2, 'solid', 'var(--operation-written)'],
		['skipped', 'unchanged', 1, 'outline', 'var(--chart-axis)'],
		['cancelled', 'partial', 1, 'stripe-vertical', 'var(--operation-deferred)'],
		['failed', 'failed', 2, 'stripe-diagonal', 'var(--operation-failed)']
	] as const) {
		expect(await blockPaints(pagesPlot, pagesTone)).toEqual([[pattern, paint]]);
		expect(await blockPaints(livePlot, liveTone)).toEqual(Array.from({ length: count }, () => [pattern, paint]));
	}
	const live = page.locator('[data-console-panel-id="live-telemetry"]');
	await expect(live.locator('[data-latest-live-pack]')).toContainText('4 ledgers packed');
	await expect(live.locator('.key > span')).toHaveText(['Packed', 'Unchanged (0)', 'Partial failure', 'Failed']);
	await expect(live.locator('[data-readout-row="Ledgers / run"]')).toContainText('1-4');
	await livePlot.locator('[data-block-tone="packed"]').last().hover();
	await expect(live.locator('[data-readout-row="Selected run"]')).toContainText('4 ledgers packed (2 changed, workflow dispatch)');
	await live.locator('details summary').click();
	await expect(live.locator('details li').filter({ hasText: '11:01 UTC' })).toContainText('/ Pushed / 4 ledgers');
	const sources = page.locator('.console-route-content + [data-console-data-dates]');
	await sources.locator('summary').press('Enter');
	await expect(sources.locator(`[data-source-kind="live"][data-range-to="${DAY}"]`))
		.toContainText('Live telemetry run reports, Pages publication reports');
	await expect(sources.locator('[data-live-snapshot]')).toHaveAttribute('datetime', generated);

	await page.locator('[data-route-tab="gardener"]').click();
	const gardener = page.locator('[data-chart-name="gardener-writes"]');
	await page.locator('[data-window-preset="7"]').click();
	await expect(gardener.locator('[data-tile-state="deferred"]')).toBeVisible();
	await expect(gardener.locator('[data-tile-state="partial"]')).toHaveCount(2);
	await expect(gardener.locator('[data-tile-state="complete"]')).toHaveCount(0);
	expect(packedReads).toBe(1);
	await expect(sources.locator(`[data-source-kind="live"][data-range-to="${DAY}"]`)).toContainText('Gardener task reports');

	await page.locator('[data-window-preset="1"]').click();
	await page.locator('[data-route-tab="council"]').click();
	const council = page.locator('[data-chart-name="council-activity"]');
	await expect(council.locator('[data-tile-state="reported"]')).toHaveCount(1);
	await expect(council.locator('[data-tile-state="failed"]')).toHaveCount(0);
	await expect(sources.locator(`[data-source-kind="live"][data-range-to="${earlier}"]`)).toContainText('Council digest reports');
	const gap = 'Council digest reports: Live snapshot unavailable for 28 Sep 2026 UTC: the file could not be read.';
	await expect(sources.locator('[data-source-status]')).toContainText(gap);
	await expect(page.locator('.console-route-content')).not.toContainText('Live snapshot unavailable');

	const before = liveAttempts.length;
	await page.locator('[data-window-preset="7"]').click();
	await expect(council.locator('[data-tile-state="failed"]')).toHaveCount(1);
	expect(liveAttempts).toHaveLength(before);
	councilAvailable = true;
	await page.getByRole('button', { name: 'Fetch the record again' }).click();
	await expect(council.locator('[data-tile-state="reported"]')).toHaveCount(2);
	await expect(sources.locator('[data-source-status]')).toHaveCount(0);
	expect(liveAttempts.slice(before)).toEqual([failedPath]);

	const refresh = sources.getByRole('button', { name: 'Refresh live telemetry', exact: true });
	async function refreshLive() {
		const previous = indexReads;
		await refresh.click();
		await expect(refresh).toBeEnabled();
		expect(indexReads - previous).toBe(1);
	}
	const packedBeforeRefresh = packedReads;
	await refreshLive(); // Clear the prior degraded snapshot.
	const warm = liveAttempts.length;
	const chart = await council.elementHandle();
	await refreshLive();
	await expect(sources.locator('[data-live-refresh-status]')).toHaveText('Live snapshot unchanged. Readings were not reloaded.');
	expect(liveAttempts).toHaveLength(warm);
	expect(await council.evaluate((element, original) => element === original, chart)).toBe(true);
	await chart.dispose();

	indexUnreadable = true;
	await refreshLive();
	await expect(sources.getByRole('status')).toContainText('Previous readings may be out of date.');
	await expect(council.locator('[data-tile-state="reported"]')).toHaveCount(2);
	expect(liveAttempts).toHaveLength(warm);
	indexUnreadable = false;

	const replacementRoot = info.outputPath('live-replacement');
	await buildRows(replacementRoot, 'council-run-records', [{ covers: DAY, rows: [
		{ ...councilPrepare(DAY), evaluation_step: 'combine_judge_results', outcome: 'failed' }
	] }]);
	const replacement = await readFile(join(replacementRoot, 'compact', ...pathFor('council-run-records').split('/')));
	const previous = manifest.ledgers['council-run-records'].days.find(({ covers }) => covers === DAY)!;
	const replacementHash = createHash('sha256').update(replacement).digest('hex');
	expect(replacementHash).not.toBe(previous.file_sha256);
	previous.file_sha256 = replacementHash;
	previous.bytes = replacement.length;

	const wrongVersion = Buffer.from(replacement);
	wrongVersion[0] ^= 1;
	liveFiles.set(failedPath, wrongVersion);
	await Promise.all([
		page.waitForEvent('console', { timeout: 15_000, predicate: (message) => message.type() === 'warning' &&
			message.text().includes('does not match its published SHA-256') }),
		refreshLive()
	]);
	await expect(sources.locator('[data-source-status]')).toContainText(gap);
	expect(new Set(liveAttempts.slice(warm))).toEqual(new Set([
		`council-run-records/${dayPath(earlier)}`,
		failedPath
	]));
	liveFiles.set(failedPath, replacement);
	await refreshLive();
	await expect(council.locator('[data-tile-state="failed"]')).toHaveCount(2);
	await expect(sources.locator('[data-live-snapshot]')).toHaveAttribute('datetime', generated);
	expect(packedReads).toBe(packedBeforeRefresh);
});

test('corpus receipts keep dated counts through a failed read and a later clock', async ({ page }, info) => {
	const ledger = 'harvest-corpus-runs';
	const earlier = daysBefore(DAY, 1);
	const root = info.outputPath('corpus-receipts');
	const receipt = {
		version: '2026-12-06', date: DAY, run_id: RUN, attempt: 1, digest_date: earlier,
		observed_at_utc: `${DAY}T09:00:00Z`, trigger: 'scheduled', status: 'applied', input_coverage: 'read',
		fault_reason: null, rows_before: 4970, rows_after: 5000, new_rows: 80, evicted_rows: 50,
		newest_captured_at: `${DAY}T08:00:00Z`, stored_bytes: 10000, rotation_month: '2026-09',
		capacity_rows: 5000, monthly_refresh_percent: 10, month_target_rows: 500, month_replaced_after: 50,
		observed_items: 82, eligible_articles: 80, invalid_items: 1, fetch_failed_items: 1,
		extract_failed_items: 0, quality_rejected_items: 0, truncated_candidates: 2,
		age_days_min: 0, age_days_p25: 2.5, age_days_median: 6, age_days_p75: 12, age_days_max: 24.7
	};
	await buildRows(root, ledger, [
		{ covers: earlier, rows: [{ ...receipt, date: earlier, run_id: `${earlier}-1`,
			observed_at_utc: `${earlier}T09:00:00Z`, rows_before: 4900, rows_after: 4970,
			new_rows: 70, evicted_rows: 0, month_replaced_after: 0, age_days_max: 23.7 }] },
		{ covers: DAY, rows: [receipt, { ...receipt, attempt: 2, observed_at_utc: `${DAY}T10:00:00Z`,
			status: 'failed', input_coverage: 'partial', fault_reason: 'write_failed',
			rows_before: null, rows_after: null, new_rows: null, evicted_rows: null,
			rotation_month: null, capacity_rows: null, month_target_rows: null, month_replaced_after: null }] }
	]);
	const index = await readFile(join(root, 'compact', ledger, 'index', 'daily.json'), 'utf8');
	const packs = new Map(await Promise.all([earlier, DAY].map(async (day) => [
		pathFor(ledger, day), await readFile(join(root, 'compact', ...pathFor(ledger, day).split('/')))
	] as const)));
	const rollingRoot = info.outputPath('rolling-corpus-receipt');
	await buildRows(rollingRoot, ledger, [{ covers: DAY, rows: [receipt, {
		...receipt, attempt: 2, observed_at_utc: `${DAY}T10:00:00Z`,
		rows_before: 5000, new_rows: 3, evicted_rows: 3,
		rotation_month: null, month_target_rows: null, month_replaced_after: null, monthly_refresh_percent: null
	}] }]);
	const rollingIndex = await readFile(join(rollingRoot, 'compact', ledger, 'index', 'daily.json'), 'utf8');
	const rollingPack = await readFile(join(rollingRoot, 'compact', ...pathFor(ledger, DAY).split('/')));
	let unavailable = false, absent = false, rolling = false;
	await page.addInitScript(() => {
		Object.defineProperty(globalThis, '__ARCHIVE_BASE_URL__', { value: '' });
		Object.defineProperty(globalThis, '__LIVE_BASE_URL__', { value: '' });
	});
	await page.route((url) => url.pathname.includes('/state/compact/'), (route) => {
		const relative = new URL(route.request().url()).pathname.split('/state/compact/')[1];
		const indexed = /^(.*)\/index\/(daily|monthly|yearly)\.json$/.exec(relative);
		if (indexed) {
			const [, name, grain] = indexed;
			if (name === ledger && absent) return route.fulfill({ status: 404 });
			return route.fulfill({ contentType: 'application/json', body: name === ledger && grain === 'daily'
				? rolling ? rollingIndex : index : JSON.stringify(compactIndex(name, grain as typeof COMPACT_PERIODS[number], [])) });
		}
		const bytes = rolling && relative === pathFor(ledger, DAY) ? rollingPack : packs.get(relative);
		if (bytes) return unavailable ? route.fulfill({ status: 503 }) : servePack(route, bytes);
		return route.fallback();
	});
	await page.clock.setFixedTime(`${DAY}T12:00:00Z`);
	// Legacy ?tab=corpus bookmark redirects cleanly to full path.
	await page.goto('/console/operations/?tab=corpus');
	await expect(page).toHaveURL(/\/console\/operations\/corpus\/$/);
	await expect(page.locator('[data-route-tab="corpus"]')).toHaveAttribute('aria-selected', 'true');
	await expect(page.locator('[data-console-active-tab]')).toHaveText('Corpus');
	const panel = page.locator('[data-console-panel-id="corpus-harvester"]');
	await expect(panel.getByRole('heading', { name: 'Corpus harvester', exact: true })).toBeVisible();
	// The (i) note lingers away after a hover, and a press keeps it until Escape.
	const help = panel.getByRole('button', { name: 'How Corpus harvester works' });
	const note = panel.getByRole('complementary', { name: 'How Corpus harvester works' });
	await help.scrollIntoViewIfNeeded();
	await help.hover();
	await expect(note).toBeVisible();
	await page.mouse.move(0, 0);
	await expect(note).toBeHidden();
	await help.click();
	await page.mouse.move(0, 0);
	await page.waitForTimeout(1000);
	await expect(note).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(note).toBeHidden();
	await expect(panel.locator('[data-corpus-outcome]')).toContainText('Corpus update failed');
	await expect(panel.locator('[data-corpus-outcome]')).toContainText('Update could not be written');
	await expect(panel.locator('[data-corpus-outcome] time')).toHaveAttribute('datetime', `${DAY}T10:00:00Z`);
	const figure = (id: string) => panel.locator(`[data-corpus-figure="${id}"]`);
	await expect(figure('intake').locator('[data-headline-value]')).toHaveText('+80');
	await expect(figure('removed').locator('[data-headline-value]')).toHaveText('-50');
	await expect(figure('rejected').locator('[data-headline-value]')).toHaveText('0');
	await expect(figure('stored')).toContainText('5,000 / 5,000');
	await expect(figure('stored').locator('[data-movement-verdict="good"]')).toContainText('+1%');
	await expect(panel.locator('[data-corpus-replacement]')).toContainText('Every one of the 50 articles removed');
	await expect(panel.locator('details')).toHaveCount(0);
	await expect(panel.locator('[data-chart-name="corpus-cadence"]')).toBeVisible();
	await expect(panel.locator('[data-chart-name="corpus-flow"]')).toBeVisible();
	const ageCard = panel.locator('[data-corpus-age-card]');
	await expect(ageCard.locator('[data-chart-name="corpus-age"]')).toBeVisible();
	await expect(ageCard).toContainText('30-day target');
	await expect(ageCard).toContainText('24 days');
	// A keyboard step lands on the day before, so each column names its own day.
	await ageCard.locator('[data-chart-name="corpus-age"]').focus();
	await page.keyboard.press('ArrowLeft');
	await expect(ageCard).toContainText('23 days');
	// By day is the default: a hovered bar moves the headline to that day.
	const storedValue = figure('stored').locator('[data-headline-value]');
	await panel.locator(`[data-corpus-flow-bar="${earlier}"]`).hover();
	await expect(storedValue).toHaveText('4,970');
	await page.mouse.move(0, 0);
	await expect(storedValue).toHaveText('5,000');
	await expect(panel.locator('[data-corpus-cadence-readout]')).toContainText('(2 runs)');
	await panel.getByText('By run', { exact: true }).click();
	await expect(panel.locator('[data-corpus-cadence-readout]')).toContainText('attempt 2');
	await expect(panel.locator('[data-corpus-cadence-readout]')).toContainText('Update could not be written');
	await panel.locator('[data-chart-name="corpus-cadence"]').focus();
	await page.keyboard.press('ArrowLeft');
	await expect(panel.locator('[data-corpus-flow-readout]')).toContainText('80 added, 50 removed');
	await expect(panel.locator('[data-chart-name="corpus-flow"] [data-day-selected="true"]')).toHaveCount(1);
	// The pin badge sits above the plot, inside the drawing.
	expect(await panel.locator('[data-chart-name="corpus-cadence"]').evaluate((svg) =>
		svg.querySelector('[data-chart-selection-cap]')!.getBoundingClientRect().top - svg.getBoundingClientRect().top
	)).toBeGreaterThanOrEqual(0);
	unavailable = true;
	const sources = page.locator('[data-console-data-dates]');
	await sources.locator('summary').click();
	await sources.getByRole('button', { name: 'Refresh telemetry', exact: true }).click();
	await expect(panel).toContainText('Evidence incomplete');
	await expect(figure('stored')).toContainText('5,000 / 5,000');
	await expect(panel.locator('[data-corpus-outcome] time')).toHaveAttribute('datetime', `${DAY}T10:00:00Z`);
	// A later clock keeps the reading dated to its own day, never relabelled as today.
	await page.clock.setFixedTime('2026-10-01T12:00:00Z');
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect(panel.locator('[data-corpus-flow]')).toContainText('28 Sep UTC');
	await expect(panel.locator('[data-corpus-flow]')).not.toContainText('so far');
	unavailable = false;
	rolling = true;
	await page.clock.setFixedTime(`${DAY}T12:00:00Z`);
	await page.reload();
	await expect(figure('removed').locator('[data-headline-value]')).toHaveText('-53');
	await expect(panel.locator('[data-corpus-replacement]')).toContainText('Every one of the 53 articles removed');
	absent = true;
	await page.reload();
	await expect(panel).toContainText('No receipts have been packed yet');
	await expect(panel.locator('[data-corpus-flow]')).toHaveCount(0);
	await expect(panel).not.toContainText('0 / 5,000');
});

test('mobile Operations A1 chrome fits 48px bar, 5 zero-clip tabs, inline Corpus header, StoneGroove popover and route sheet at 390x844', async ({ page }, info) => {
	const mobileDay = '2026-08-20';
	const root = info.outputPath('mobile-operations-chrome');
	await buildRows(root, 'harvest-corpus-runs', [{
		covers: mobileDay,
		rows: [{
			version: '2026-12-06', date: mobileDay, run_id: `${mobileDay}-1`, attempt: 1, digest_date: mobileDay,
			observed_at_utc: `${mobileDay}T09:00:00Z`, trigger: 'scheduled', status: 'applied', input_coverage: 'read',
			fault_reason: null, rows_before: 4950, rows_after: 5000, new_rows: 50, evicted_rows: 20,
			newest_captured_at: `${mobileDay}T08:00:00Z`, stored_bytes: 10000, rotation_month: '2026-08',
			capacity_rows: 5000, monthly_refresh_percent: 10, month_target_rows: 500, month_replaced_after: 20,
			observed_items: 50, eligible_articles: 50, invalid_items: 0, fetch_failed_items: 0,
			extract_failed_items: 0, quality_rejected_items: 0, truncated_candidates: 0
		}]
	}]);
	const corpusIndex = await readFile(join(root, 'compact', 'harvest-corpus-runs', 'index', 'daily.json'), 'utf8');
	const corpusPack = await readFile(join(root, 'compact', ...pathFor('harvest-corpus-runs', mobileDay).split('/')));
	let release = () => {};
	const held = new Promise<void>((resolve) => { release = resolve; });
	await page.addInitScript(() => {
		Object.defineProperty(globalThis, '__ARCHIVE_BASE_URL__', { value: '' });
		Object.defineProperty(globalThis, '__LIVE_BASE_URL__', { value: '' });
	});
	await page.route((url) => url.pathname.includes('/state/compact/'), (route) => {
		const relative = new URL(route.request().url()).pathname.split('/state/compact/')[1];
		const indexed = /^(.*)\/index\/(daily|monthly|yearly)\.json$/.exec(relative);
		if (indexed) {
			const [, name, grain] = indexed;
			return route.fulfill({
				contentType: 'application/json',
				body: name === 'harvest-corpus-runs' && grain === 'daily'
					? corpusIndex
					: JSON.stringify(compactIndex(name, grain as typeof COMPACT_PERIODS[number], []))
			});
		}
		if (relative === pathFor('harvest-corpus-runs', mobileDay)) return held.then(() => servePack(route, corpusPack));
		return route.fulfill({ status: 404 });
	});
	await page.clock.setFixedTime(`${mobileDay}T12:00:00Z`);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/console/operations/corpus/');
	const loading = page.locator('[data-console-panel-id="corpus-harvester"]');
	const leftEdges = () => loading.evaluate((node) => [
		node.querySelector('.panel-title-row')!.getBoundingClientRect().left,
		node.querySelector('[data-sliding-groove]')!.getBoundingClientRect().left
	].map(Math.round));
	await expect(loading.locator('[data-sliding-groove]')).toBeVisible();
	const [titleLeft, grooveLeft] = await leftEdges();
	expect(grooveLeft, 'the toggle starts at the left edge while the record loads').toBe(titleLeft);
	release();
	await expect(page.locator('[data-console-panels="operations"]')).toHaveAttribute('data-route-state', 'ok');

	const topbar = page.locator('[data-console-topbar]');
	const topbarBox = await topbar.boundingBox();
	expect(topbarBox).not.toBeNull();
	expect(Math.round(topbarBox!.height)).toBeLessThanOrEqual(49);
	await expect(page.getByText('Console menu', { exact: true })).toHaveCount(0);

	const firstPanelTop = await page.locator('[data-console-panel]').first().evaluate(
		(node) => Math.round(node.getBoundingClientRect().top + window.scrollY)
	);
	expect(firstPanelTop, 'mobile Operations chrome above Panel 1').toBeLessThanOrEqual(112);

	const tabs = page.locator('[data-route-tabs]');
	const tabGeometry = await tabs.evaluate((bar) => ({
		overflows: bar.scrollWidth > bar.clientWidth + 1,
		items: [...bar.querySelectorAll('[data-route-tab]')].map((el) => {
			const rect = el.getBoundingClientRect();
			return { id: el.getAttribute('data-route-tab'), left: rect.left, right: rect.right, height: rect.height };
		})
	}));
	expect(tabGeometry.overflows).toBe(false);
	expect(tabGeometry.items).toHaveLength(5);
	for (const item of tabGeometry.items) {
		expect(item.left).toBeGreaterThanOrEqual(0);
		expect(item.right).toBeLessThanOrEqual(390);
		expect(item.height).toBeGreaterThanOrEqual(39);
	}

	const corpusPanel = page.locator('[data-console-panel-id="corpus-harvester"]');
	const headerBoxes = await corpusPanel.evaluate((node) => {
		const title = node.querySelector('.panel-title-row')!.getBoundingClientRect();
		const groove = node.querySelector('[data-sliding-groove]')!;
		const toggle = groove.getBoundingClientRect();
		const controls = node.querySelector('[data-panel-controls]')!.getBoundingClientRect();
		return {
			below: toggle.top >= title.bottom,
			sameRow: toggle.top < controls.bottom && controls.top < toggle.bottom,
			apart: toggle.right < controls.left,
			grooveBg: getComputedStyle(groove).backgroundImage,
			grooveColor: getComputedStyle(groove).backgroundColor
		};
	});
	expect(headerBoxes.below, 'the toggle row sits under the title on 390px').toBe(true);
	expect(headerBoxes.sameRow && headerBoxes.apart, 'toggle left, Query and Refresh right').toBe(true);
	expect(headerBoxes.grooveBg).toBe('none');
	expect(headerBoxes.grooveColor).toBe('rgb(17, 17, 15)');

	await page.locator('[data-mobile-window-trigger]').click();
	const popover = page.locator('[data-mobile-window-popover]');
	await expect(popover).toBeVisible();
	await expect(popover.locator('[data-sliding-groove]')).toHaveCSS('background-image', 'none');
	await page.locator('[data-window-preset="7"]').click();
	await expect(popover).toHaveCount(0);
	await expect(page.locator('[data-mobile-window-trigger]')).toContainText('7D');

	await page.locator('[data-mobile-route-trigger]').click();
	const sheet = page.locator('[data-console-route-sheet]');
	await expect(sheet).toBeVisible();
	await expect(sheet).toHaveAttribute('role', 'dialog');
	await expect(sheet).toHaveAttribute('aria-modal', 'true');
	await page.keyboard.press('Escape');
	await expect(sheet).toHaveCount(0);
	await expect(page.locator('[data-mobile-route-trigger]')).toBeFocused();

	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
