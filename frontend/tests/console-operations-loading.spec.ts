/** Do the real Operations reads keep their own space, readiness and retries? */
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Route } from '@playwright/test';
import { expect, test } from './support/door-page';
import { buildRows, compactIndex } from './support/ledger-lifecycle';
import { COMPACT_PERIODS } from '../src/lib/data/compact-index';

const DAY = '2026-09-28';
const RUN = `${DAY}-1`;
const fileDay = DAY.replaceAll('-', '/');
const hostMonth = 'host-fingerprint/monthly/2026/08.parquet';
const host = resolve('..', 'tests', 'fixtures', 'ledger-door', 'state', 'compact', 'host-fingerprint');
const reports = ['council-run-records', 'gardener'] as const;
const pathFor = (ledger: typeof reports[number]) => `${ledger}/daily/${fileDay}.parquet`;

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

test('slow pack and report reads leave ready evidence visible and reuse settled windows', async ({ page }, info) => {
	const root = info.outputPath('operations-inputs');
	const prepare = {
		date: DAY, run_id: RUN, attempt: 1, judge_id: 'example-judge', started_at: `${DAY}T09:00:00Z`,
		evaluation_step: 'select_judge_work', work_part_index: null, work_part_count: 1, outcome: 'completed'
	};
	await buildRows(root, 'council-run-records', [{ covers: DAY, footer: footer('council-run-records'), rows: [
		prepare, { ...prepare, evaluation_step: 'evaluate_work_part', work_part_index: 0, outcome: 'failed' }
	]}]);
	await buildRows(root, 'gardener', [{ covers: DAY, footer: footer('gardener'), rows: [{
		date: DAY, run_id: RUN, attempt: 1, job: 'run-tasks', shard: 0, task: 'compact-gardener',
		work_ended_at: `${DAY}T08:00:00Z`, dry_run: false, selected: 0, deleted: 0, bytes_freed: 0,
		stopped_because: 'deferred', fault: 'packed-file-unreadable', resume_from: null, candidates_seen: 1,
		handled_through: null, recovered: '[]'
	}]}]);
	const inputs = await Promise.all(reports.map(async (ledger) => ({
		ledger,
		index: await readFile(join(root, 'compact', ledger, 'index', 'daily.json'), 'utf8'),
		pack: await readFile(join(root, 'compact', ledger, 'daily', ...DAY.split('-').slice(0, 2), `${DAY.slice(-2)}.parquet`))
	})));
	const hostIndex = await readFile(join(host, 'index', 'monthly.json'), 'utf8');
	const hostPack = await readFile(join(host, 'monthly', '2026', '08.parquet'));
	const packPlan = hold(), monthly = hold(), dailyFooter = hold(), task = hold(), council = hold();
	let councilAvailable = false;
	let packRequests = 0;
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
			await monthly.promise;
			return servePack(route, hostPack);
		}
		const input = inputs.find((one) => pathFor(one.ledger) === relative);
		if (input === undefined) return route.fallback();
		packRequests++;
		await (input.ledger !== 'gardener' ? council.promise : url.searchParams.has('read') ? dailyFooter.promise : task.promise);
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
	const pending = page.locator('[data-gardener-pending]');
	const councilReserved = page.locator('[data-reserved="council-activity"]');
	const reserved = page.locator('[data-reserved="gardener-writes"]');
	const overview = page.locator('[data-chart-name="council-activity"]');
	const receipt = page.locator('[data-monthly-write]');
	const standing = page.locator('[data-console-panels="operations"]');
	await expect(pending).toContainText('monthly pack check');
	await expect(councilReserved).toContainText('Loading chart data');
	await expect(reserved).toContainText('Loading chart data');
	await expect(standing).toHaveAttribute('data-shimmer', 'on');
	await expect(reserved).toHaveCSS('background-image', 'none');

	council.release();
	const retry = page.getByRole('button', { name: 'Fetch the record again' });
	await expect(retry).toBeVisible();
	await expect(reserved).toBeVisible();
	councilAvailable = true;
	await retry.click();
	await expect(overview).toBeVisible();
	await expect(page.getByRole('heading', { name: 'LLM Console', exact: true })).toBeVisible();
	await expect(overview.locator('[data-tile-state="reported"]')).toBeVisible();
	await expect(overview.locator('[data-tile-state="failed"]')).toBeVisible();
	await expect(overview.locator('[data-tile-state="written"]')).toHaveCount(0);
	await expect(page.getByRole('region', { name: 'Work reported by example-judge' })).toBeVisible();
	await expect(reserved).toBeVisible();

	packPlan.release();
	await expect(pending).toContainText('task reports');
	await expect(pending).not.toContainText('yearly pack check');
	await expect(reserved).toBeVisible();
	dailyFooter.release();
	monthly.release();
	await expect(receipt).toContainText('Latest monthly write');
	await expect(pending).toContainText('task reports');
	await expect(overview).toBeVisible();
	task.release();
	await expect(standing).not.toHaveAttribute('data-route-state', 'loading');
	await expect(page.locator('[data-chart-name="gardener-writes"] [data-tile-state="deferred"]')).toBeVisible();
	await expect(pending).toHaveCount(0);
	const dates = page.locator('[data-console-data-dates]');
	const reportsRead = dates.locator(`[data-source-kind="staged"][data-range-to="${DAY}"]`);
	await expect(reportsRead).toHaveCount(1);
	await expect(reportsRead).toContainText('Council digest reports, Gardener task reports, Verified pack writes');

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
	await expect(overview).toBeVisible();
	await expect(receipt).toBeVisible();
	await expect(standing).not.toHaveAttribute('data-route-state', 'loading');
	expect(await painted.evaluate((watch) => watch.finish())).toEqual([]);
	await painted.dispose();
	expect(packRequests).toBe(before);
	await dates.locator('summary').click();
	await dates.getByRole('button', { name: 'Refresh telemetry' }).click();
	await expect.poll(() => packRequests).toBeGreaterThan(before);
	await expect(standing).not.toHaveAttribute('data-route-state', 'loading');
	await expect(reportsRead).toContainText('Council digest reports, Gardener task reports, Verified pack writes');
});
