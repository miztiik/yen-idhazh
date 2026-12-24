/**
 * Does the live telemetry overlay validate its manifest, respect compact precedence
 * without duplicates, degrade cleanly on 404, answer for uncompacted ledgers, and
 * refresh cleanly?
 *
 * Uses real DuckDB Parquet files written into ephemeral test output folders and
 * in-memory recorded responses (no network, no mocks).
 */

import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import {
	LIVE_INDEX_VERSION,
	LiveDayEntrySchema,
	LiveIndexSchema,
	LiveLedgerRecordSchema
} from '../../packages/common-contracts/src/schemas/live-index.schema';
import { createQueryWindow, type PanelQuery } from '../src/lib/console/queries/window';
import { dropOwnedViews, readAsk, readAskCost } from '../src/lib/data/ask-reader';
import { configuredCatalog } from '../src/lib/data/configured-catalog';
import { nodeEngine } from '../src/lib/data/engine';
import { compactBytes, fetchedBytes, liveBytes, type Fetcher } from '../src/lib/data/fetched-bytes';
import { parseLedgerCatalog, type LedgerCatalog } from '../src/lib/data/ledger-catalog';
import { readColumns } from '../src/lib/data/ledger-columns';
import { LIVE_INDEX_STAMP, readLiveIndex, type LiveDayEntry, type LiveIndex } from '../src/lib/data/live-index';
import { pageKeeper, type EngineOpener } from '../src/lib/data/page-keeper';
import { panelHandoff } from '../src/lib/data/panel-handoff';
import { questionReader } from '../src/lib/data/question-reader';
import { dataPath, indexPath, ledgerFolder } from '../src/lib/data/slice-reader';
import type { DateStamp, LedgerName } from '../src/lib/data/slice-shapes';
import { engineExtensionRepository } from '../src/lib/server/config';
import { buildLedger, buildRows, compactIndex, type BuiltCell } from './support/ledger-lifecycle';

const STAGED_PREFIX = 'https://staged.test';
const COMPACT_PREFIX = 'https://compact.test/repo';
const LIVE_PREFIX = 'https://live.test/repo';
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const resolver = createRequire(import.meta.url);
const locate = (specifier: string): string => resolver.resolve(specifier);

const trackedEngines = new Set<Awaited<ReturnType<EngineOpener>>>();
test.afterEach(async () => {
	for (const engine of trackedEngines) await dropOwnedViews(engine);
	trackedEngines.clear();
});

function makeEngine(): { open: EngineOpener } {
	let instance: Awaited<ReturnType<EngineOpener>> | null = null;
	return {
		open: async () => {
			if (instance !== null) return instance;
			instance = await nodeEngine(locate, engineExtensionRepository());
			trackedEngines.add(instance);
			return instance;
		}
	};
}

function sqlLiteral(value: BuiltCell): string {
	if (value === null) return 'NULL';
	if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
	if (typeof value === 'string') return `'${value.replaceAll("'", "''")}'`;
	return `CAST(${value} AS ${Number.isInteger(value) ? 'BIGINT' : 'DOUBLE'})`;
}

let stagedCounter = 0;

async function writeLiveDay(
	liveRoot: string,
	ledger: LedgerName,
	covers: DateStamp,
	rows: readonly Readonly<Record<string, BuiltCell>>[],
	setAside = 0
): Promise<LiveDayEntry> {
	const [year, month, day] = covers.split('-');
	const rel = `${ledgerFolder(configuredCatalog, ledger)}/${year}/${month}/${day}.parquet`;
	const target = path.join(liveRoot, ...rel.split('/'));
	mkdirSync(path.dirname(target), { recursive: true });
	const engine = await nodeEngine(locate, engineExtensionRepository());
	const cols = Object.keys(rows[0]!);
	const values = rows
		.map((row) => `('${covers}', ${cols.map((col) => sqlLiteral(row[col]!)).join(', ')})`)
		.join(', ');
	const quoted = cols.map((col) => `"${col.replaceAll('"', '""')}"`).join(', ');
	// Write to a fresh path so Node DuckDB never reuses a cached VFS handle on replacement.
	stagedCounter += 1;
	const staging = `${target}.${stagedCounter}.tmp.parquet`;
	const to = staging.replaceAll('\\', '/').replaceAll("'", "''");
	await engine.rows(
		`COPY (SELECT * FROM (VALUES ${values}) AS t(covers, ${quoted})) TO '${to}' (FORMAT parquet)`,
		[]
	);
	const bytes = readFileSync(staging);
	writeFileSync(target, bytes);
	unlinkSync(staging);
	return {
		covers,
		rows: rows.length,
		bytes: statSync(target).size,
		file_sha256: createHash('sha256').update(bytes).digest('hex'),
		set_aside: setAside
	};
}

function writeLiveManifest(liveRoot: string, index: LiveIndex): void {
	mkdirSync(liveRoot, { recursive: true });
	writeFileSync(path.join(liveRoot, 'index.json'), JSON.stringify(index, null, 2));
}

interface AskedRequest {
	path: string;
	version: string | null;
	cache: RequestCache | undefined;
	status: number;
}

function serveDir(
	dir: string,
	prefix: string,
	mount: 'state' | 'state/live',
	overrides: Record<string, { status: number; body?: Uint8Array } | 'throw'> = {}
): { fetcher: Fetcher; asked: AskedRequest[] } {
	const asked: AskedRequest[] = [];
	const root = `${prefix}/${mount}/`;
	const fetcher: Fetcher = async (url, init) => {
		expect(url.startsWith(root), `${url} is not under ${root}`).toBe(true);
		const parsed = new URL(url);
		const relative = decodeURIComponent(parsed.pathname.slice(new URL(root).pathname.length));
		const override = overrides[relative];
		if (override === 'throw') {
			asked.push({ path: relative, version: parsed.searchParams.get('v'), cache: init.cache, status: 0 });
			throw new TypeError('Failed to fetch');
		}
		if (override !== undefined) {
			asked.push({ path: relative, version: parsed.searchParams.get('v'), cache: init.cache, status: override.status });
			return new Response(override.body === undefined ? null : override.body.slice().buffer, { status: override.status });
		}
		const file = path.join(dir, ...relative.split('/'));
		if (!existsSync(file)) {
			asked.push({ path: relative, version: parsed.searchParams.get('v'), cache: init.cache, status: 404 });
			return new Response(null, { status: 404 });
		}
		const bytes = new Uint8Array(readFileSync(file));
		asked.push({ path: relative, version: parsed.searchParams.get('v'), cache: init.cache, status: 200 });
		return new Response(bytes.slice().buffer, { status: 200 });
	};
	return { fetcher, asked };
}

async function captureWarnings<T>(run: () => Promise<T>): Promise<{ result: T; warned: string[] }> {
	const warned: string[] = [];
	const original = console.warn;
	console.warn = (...args: unknown[]) => { warned.push(args.map(String).join(' ')); };
	try {
		return { result: await run(), warned };
	} finally {
		console.warn = original;
	}
}

test.describe('Panel handoff', () => {
	const ledger = 'published';
	const stageDay = '2026-10-30';
	const archiveDay = '2026-10-31';
	const liveDay = '2026-11-01';
	const generated = `${liveDay}T11:50:00Z`;
	const span = { from: stageDay, to: liveDay, columns: ['covers', 'label'] };
	const parquetPaths = (source: ReturnType<typeof serveDir>) => source.asked
		.map(({ path }) => path).filter((path) => path.endsWith('.parquet'));
	const dayPath = (day: DateStamp) => `published/${day.replaceAll('-', '/')}.parquet`;
	const monthPath = dataPath(configuredCatalog, ledger, 'monthly', '2026-10');
	const diskPath = (root: string, key: string) => path.join(root, ...key.split('/'));

	function bind(
		roots: { staged: string; archive: string; live: string },
		options: {
			archiveEnabled?: boolean; liveEnabled?: boolean; archiveCatalog?: LedgerCatalog;
			maxTailDays?: number; maxFiles?: number; maxBytes?: number;
		} = {}
	) {
		const engine = makeEngine();
		const staged = serveDir(roots.staged, STAGED_PREFIX, 'state');
		const archive = serveDir(roots.archive, COMPACT_PREFIX, 'state');
		const live = serveDir(roots.live, LIVE_PREFIX, 'state/live');
		const stagedKeeper = pageKeeper(fetchedBytes(STAGED_PREFIX, staged.fetcher), engine.open, configuredCatalog);
		let archiveKeeper = pageKeeper(compactBytes(COMPACT_PREFIX, archive.fetcher), engine.open, options.archiveCatalog ?? configuredCatalog);
		const liveKeeper = pageKeeper(liveBytes(LIVE_PREFIX, live.fetcher), engine.open, configuredCatalog);
		let registryReads = 0;
		const makeReader = () => panelHandoff(stagedKeeper, {
			live: options.liveEnabled === false ? undefined : liveKeeper,
			archive: options.archiveEnabled === false ? undefined : async () => { registryReads++; return archiveKeeper; },
			maxTailDays: options.maxTailDays ?? 7, maxFiles: options.maxFiles ?? 128, maxBytes: options.maxBytes ?? 10_000_000
		});
		let reader = makeReader();
		return {
			get reader() { return reader; },
			archive, live, get registryReads() { return registryReads; },
			refreshArchive() {
				archiveKeeper = archiveKeeper.freshIndexes();
				reader = makeReader();
			},
			release: () => Promise.all([stagedKeeper.release(), archiveKeeper.release(), liveKeeper.release()])
		};
	}

	function rootsFor(root: string) {
		return { staged: path.join(root, 'staged'), archive: path.join(root, 'archive'), live: path.join(root, 'live') };
	}

	async function stagedReport(root: string) {
		await buildRows(root, ledger, [{ covers: stageDay, rows: [{ label: 'staged' }] }]);
	}

	async function liveReport(root: string, compactThrough: DateStamp | null, withStale = false) {
		const latest = await writeLiveDay(root, ledger, liveDay, [{ label: 'live' }]);
		const days = withStale
			? [await writeLiveDay(root, ledger, archiveDay, [{ label: 'stale live' }]), latest]
			: [latest];
		writeLiveManifest(root, {
			generated_at_utc: generated, max_tail_days: 7, ledgers: { [ledger]: { compact_through: compactThrough, days } }
		});
		return latest.bytes;
	}

	async function monthlyBridge(root: string) {
		await buildLedger(root, {
			ledger, pinned: archiveDay, days: [{ ago: 1, rows: 1 }, { ago: 0, rows: 1 }],
			closedMonths: ['2026-10'], columns: { label: 'archive' }
		});
		return statSync(diskPath(root, monthPath)).size;
	}

	test('a fresh archive inventory takes over a live day without rereading the existing pack', async ({}, info) => {
		const roots = rootsFor(info.outputPath('live-handoff-refresh'));
		await stagedReport(roots.staged);
		await buildRows(roots.archive, ledger, [
			{ covers: archiveDay, rows: [{ label: 'archive' }] },
			{ covers: liveDay, rows: [{ label: 'newly packed' }] }
		]);
		await liveReport(roots.live, archiveDay);
		const dayPack = (day: DateStamp) => dataPath(configuredCatalog, ledger, 'daily', day);
		const daily = diskPath(roots.archive, indexPath(configuredCatalog, ledger, 'daily'));
		const compacted = readFileSync(daily);
		writeFileSync(daily, JSON.stringify(compactIndex(ledger, 'daily', [
			{ covers: archiveDay, rows: 1, bytes: statSync(diskPath(roots.archive, dayPack(archiveDay))).size }
		])));

		const bound = bind(roots);
		try {
			const before = await bound.reader.slice(ledger, span);
			expect(before.rows.map(({ label }) => label)).toEqual(['staged', 'archive', 'live']);
			writeFileSync(daily, compacted);
			bound.refreshArchive();
			const after = await bound.reader.slice(ledger, span);
			expect(after.rows.map(({ label }) => label)).toEqual(['staged', 'archive', 'newly packed']);
			expect(parquetPaths(bound.archive)).toEqual([dayPack(archiveDay), dayPack(liveDay)]);
			expect(parquetPaths(bound.live)).toEqual([dayPath(liveDay)]);
		} finally {
			await bound.release();
		}
	});

	test('panelHandoff memoizes valid ledger resolutions across concurrent reach and slice calls, and retries after failure', async ({}, info) => {
		const roots = rootsFor(info.outputPath('memoized-handoff'));
		await stagedReport(roots.staged);
		await monthlyBridge(roots.archive);
		await liveReport(roots.live, archiveDay);
		const bound = bind(roots);
		try {
			const [reach, first, second] = await Promise.all([
				bound.reader.reach(ledger),
				bound.reader.slice(ledger, span),
				bound.reader.slice(ledger, { ...span, from: archiveDay, to: liveDay })
			]);
			expect(reach).toMatchObject({ state: 'ok', through: liveDay });
			expect(first.state).toBe('ok');
			expect(second.state).toBe('ok');
			await bound.reader.slice(ledger, { ...span, from: stageDay, to: archiveDay });
			expect(bound.registryReads).toBe(1);
		} finally {
			await bound.release();
		}

		// A transient archive failure is not permanently cached, so the next call succeeds on retry.
		const engine = makeEngine();
		const staged = serveDir(roots.staged, STAGED_PREFIX, 'state');
		const archive = serveDir(roots.archive, COMPACT_PREFIX, 'state');
		const live = serveDir(roots.live, LIVE_PREFIX, 'state/live');
		const stagedKeeper = pageKeeper(fetchedBytes(STAGED_PREFIX, staged.fetcher), engine.open, configuredCatalog);
		const archiveKeeper = pageKeeper(compactBytes(COMPACT_PREFIX, archive.fetcher), engine.open, configuredCatalog);
		const liveKeeper = pageKeeper(liveBytes(LIVE_PREFIX, live.fetcher), engine.open, configuredCatalog);
		let attempts = 0;
		const retrying = panelHandoff(stagedKeeper, {
			live: liveKeeper,
			archive: async () => {
				attempts += 1;
				if (attempts === 1) throw new Error('transient registry error');
				return archiveKeeper;
			},
			maxTailDays: 7, maxFiles: 128, maxBytes: 10_000_000
		});
		try {
			const { result: blocked } = await captureWarnings(() => retrying.slice(ledger, span));
			expect(blocked.coverage?.issues.some((issue) => issue.reason === 'watermark-unverified')).toBe(true);
			const recovered = await retrying.slice(ledger, span);
			expect(recovered.rows.map(({ label }) => label)).toEqual(['staged', 'archive', 'live']);
			expect(recovered.coverage?.issues).toEqual([]);
			await retrying.reach(ledger);
			expect(attempts).toBe(2);
		} finally {
			await Promise.all([stagedKeeper.release(), archiveKeeper.release(), liveKeeper.release()]);
		}
	});

	test('Hardware token history spans staged, bridged and live rows but withholds warnings after a file fails', async ({}, info) => {
		const rowsForTokens = (date: string, input: number, run: number, visualAsked = false) => ({
			date, run_id: `${date}-${run}`, input_tokens: input, output_tokens: 50, model_id: 'test-model',
			model_quantisation: 'test-quantisation', n_ctx_configured: 2048, n_parallel: 1, n_threads: 2, n_batch: 8,
			temperature: 0.25, label_budget_tokens: null, summary_budget_tokens: 64, run_visual_decision: visualAsked
		});
		const roots = rootsFor(info.outputPath('token-history'));
		const tokens = 'item-health';
		await buildRows(roots.staged, tokens, [{ covers: stageDay, rows: [rowsForTokens(stageDay, 100, 1), rowsForTokens(stageDay, 100, 2)] }]);
		await buildRows(roots.archive, tokens, [
			{ covers: stageDay, rows: [rowsForTokens(stageDay, 100, 1)] },
			{ covers: archiveDay, rows: [rowsForTokens(archiveDay, 100, 1)] }
		]);
		// One run whose articles differ on whether the model was asked for a chart.
		const current = [rowsForTokens(liveDay, 250, 1), rowsForTokens(liveDay, 250, 1, true)];
		const live = await writeLiveDay(roots.live, tokens, liveDay, current);
		writeLiveManifest(roots.live, {
			generated_at_utc: generated, max_tail_days: 7,
			ledgers: { [tokens]: { compact_through: archiveDay, days: [live] } }
		});
		const options = { historyRuns: 2, minimumRuns: 2, multiplier: 3, settingsFrom: stageDay, settingsThrough: liveDay, changeDays: [], openDay: '2026-11-02' };
		const assess = (result: { rows: readonly Record<string, unknown>[] }) => result.rows.find((row) =>
			row.by_day === false && row.run_id === current[0].run_id && row.trace === 'read');
		const assessDay = (result: { rows: readonly Record<string, unknown>[] }) => result.rows.find((row) =>
			row.by_day === true && row.date === liveDay && row.trace === 'read');
		const complete = bind(roots);
		try {
			expect(await complete.reader.reach(tokens)).toMatchObject({ state: 'ok', through: liveDay });
			const history = await complete.reader.tokenDeviations(stageDay, liveDay, options);
			expect(assess(history)).toMatchObject({
				value: 500, prior_count: 2, warning: true, reason: null
			});
			expect(history.coverage?.served.map(({ source }) => source)).toEqual(['staged', 'archive', 'live']);
			// A day total is compared with earlier day totals, once its day has ended.
			expect(assessDay(history)).toMatchObject({ value: 500, prior_count: 2, prior_mean: 150, warning: true, reason: null });
			const openToday = await complete.reader.tokenDeviations(stageDay, liveDay, { ...options, openDay: liveDay });
			expect(assessDay(openToday)).toMatchObject({ value: 500, warning: null, reason: 'day-open' });
			const settingsLag = await complete.reader.tokenDeviations(stageDay, liveDay, { ...options, settingsThrough: archiveDay });
			expect(assess(settingsLag)).toMatchObject({ warning: null, reason: 'settings-unavailable' });
		} finally {
			await complete.release();
		}

		const archiveFile = diskPath(roots.archive, dataPath(configuredCatalog, tokens, 'daily', archiveDay));
		writeFileSync(archiveFile, Buffer.alloc(statSync(archiveFile).size));
		const partial = bind(roots);
		try {
			const { result } = await captureWarnings(() => partial.reader.tokenDeviations(stageDay, liveDay, options));
			expect(result).toMatchObject({ state: 'ok', coverage: {
				issues: [{ from: archiveDay, to: archiveDay, source: 'archive', reason: 'file-unreadable' }]
			} });
			expect(assess(result)).toMatchObject({ value: 500, warning: null, prior_count: null, reason: 'incomplete-history' });
			expect(result.rows.some((row) => row.warning !== null)).toBe(false);
		} finally {
			await partial.release();
		}
	});

	for (const failure of [null, 'archive', 'live', 'corrupt archive'] as const) {
		test(failure ? `${failure} file failure after reach leaves only its own day unavailable`
			: 'the canonical archive month bridges staged and live days without repeating either day', async ({}, info) => {
			const roots = rootsFor(info.outputPath('handoff'));
			await stagedReport(roots.staged);
			const monthBytes = await monthlyBridge(roots.archive);
			const liveLength = await liveReport(roots.live, stageDay, true);
			const bound = bind(roots, { maxFiles: 2, maxBytes: monthBytes + liveLength });
			try {
				expect(await bound.reader.reach(ledger)).toMatchObject({ state: 'ok', through: liveDay });
				expect(parquetPaths(bound.archive)).toEqual([]);
				expect(parquetPaths(bound.live)).toEqual([]);
				const missing = failure === 'corrupt archive' ? 'archive' : failure;
				if (failure === 'archive') unlinkSync(diskPath(roots.archive, monthPath));
				if (failure === 'corrupt archive') writeFileSync(diskPath(roots.archive, monthPath), Buffer.alloc(monthBytes));
				if (missing === 'live') unlinkSync(diskPath(roots.live, dayPath(liveDay)));
				const query = { name: 'handoff', ledger, columns: span.columns, span: 'window' } satisfies PanelQuery;
				const window = createQueryWindow({ reach: bound.reader.reach, rows: bound.reader.slice });
				const range = { from: span.from, to: span.to, days: 3, asked: 3 };
				const { result } = await captureWarnings(() => window.sliceOnce(query, range));
				const expected = [
					{ covers: stageDay, label: 'staged' },
					...(missing === 'archive' ? [] : [{ covers: archiveDay, label: 'archive' }]),
					...(missing === 'live' ? [] : [{ covers: liveDay, label: 'live' }])
				];
				const gap = missing === 'archive' ? archiveDay : liveDay;
				expect(result).toMatchObject({
					state: 'ok', rows: expected, through: missing === 'live' ? archiveDay : liveDay,
					coverage: {
						served: expected.map(({ covers, label }) => ({ source: label, from: covers, to: covers })),
						issues: missing === null ? [] : [{
							source: missing, reason: failure === 'corrupt archive' ? 'file-unreadable' : 'file-missing', from: gap, to: gap
						}],
						liveGeneratedAt: missing === 'live' ? null : generated
					}
				});
				expect(parquetPaths(bound.archive)).toEqual([monthPath]);
				expect(parquetPaths(bound.live)).toEqual([dayPath(liveDay)]);
				expect(window.heldSlice(query, range)).toBe(missing === null ? result : null);
				if (missing !== null) {
					const { result: unreadable } = await captureWarnings(() => bound.reader.slice(ledger, { ...span, from: gap, to: gap }));
					expect(unreadable).toMatchObject({ state: 'unreachable', at: gap, rows: [], coverage: { served: [] } });
				}
			} finally { await bound.release(); }
		});
	}

	test('a disabled live source leaves the staged answer alone and never opens the archive', async ({}, info) => {
		const roots = rootsFor(info.outputPath('disabled'));
		await stagedReport(roots.staged);
		const bound = bind(roots, { liveEnabled: false });
		try {
			expect(await bound.reader.reach(ledger)).toMatchObject({ state: 'ok', through: stageDay });
			const answer = await bound.reader.slice(ledger, span);
			expect(answer).toMatchObject({ state: 'ok', rows: [{ covers: stageDay, label: 'staged' }], through: stageDay });
			expect(answer).not.toHaveProperty('coverage');
			expect(bound.registryReads).toBe(0);
		} finally { await bound.release(); }
	});

	test('a ledger with no first pack can read a live day when all three archive indexes are absent', async ({}, info) => {
		const roots = rootsFor(info.outputPath('unpacked'));
		await liveReport(roots.live, null);
		const bound = bind(roots);
		try {
			expect(await bound.reader.reach(ledger)).toMatchObject({ state: 'ok', first: liveDay, through: liveDay });
			expect(parquetPaths(bound.live)).toEqual([]);
			expect(await bound.reader.slice(ledger, span)).toMatchObject({
				state: 'ok', rows: [{ covers: liveDay, label: 'live' }],
				coverage: { served: [{ source: 'live', from: liveDay, to: liveDay }], issues: [] }
			});
			expect(bound.archive.asked.map(({ status }) => status)).toEqual([404, 404, 404]);
		} finally { await bound.release(); }
	});

	for (const failure of ['disabled', 'incomplete', 'wrong-prefix', 'behind'] as const) {
		test(`keeps verified compact readings when the live tail cannot be confirmed (${failure})`, async ({}, info) => {
			const roots = rootsFor(info.outputPath('unverified'));
			await stagedReport(roots.staged);
			if (failure === 'incomplete') {
				await monthlyBridge(roots.archive);
				unlinkSync(diskPath(roots.archive, indexPath(configuredCatalog, ledger, 'yearly')));
			}
			const keepArchive = failure === 'behind';
			if (keepArchive) {
				await monthlyBridge(roots.archive);
				const newer = '2026-11-02';
				const day = await writeLiveDay(roots.live, ledger, newer, [{ label: 'live' }]);
				writeLiveManifest(roots.live, {
					version: LIVE_INDEX_STAMP, generated_at_utc: `${newer}T11:50:00Z`, max_tail_days: 7,
					ledgers: { [ledger]: { compact_through: liveDay, days: [day] } }
				});
			} else {
				await liveReport(roots.live, archiveDay);
			}
			const archiveCatalog = failure === 'wrong-prefix' ? parseLedgerCatalog({ families: [{
				name: 'other', lifecycle_status: 'active', description: 'Other published ledgers', onboarded: stageDay,
				ledgers: [{ name: ledger, prefix: ['other', ledger], grain: 'raw-and-compact', publish_to_data_explorer: true }]
			}] }) : undefined;
			const bound = bind(roots, { archiveEnabled: failure !== 'disabled', archiveCatalog });
			try {
				const { result } = await captureWarnings(() => bound.reader.slice(ledger, span));
				expect(result).toMatchObject({
					state: 'ok', rows: [{ covers: stageDay, label: 'staged' },
						...(keepArchive ? [{ covers: archiveDay, label: 'archive' }] : [])],
					through: keepArchive ? archiveDay : stageDay,
					coverage: { issues: [{ source: 'archive', from: keepArchive ? liveDay : archiveDay, to: liveDay }] }
				});
				expect(parquetPaths(bound.archive)).toEqual(keepArchive ? [monthPath] : []);
				expect(parquetPaths(bound.live)).toEqual([]);
				if (archiveCatalog) expect([...bound.archive.asked, ...bound.live.asked]).toEqual([]);
			} finally { await bound.release(); }
		});
	}

	for (const refused of [false, true]) {
		test(refused ? 'a refused live manifest qualifies the staged and archive answer'
			: 'an absent live manifest is not a fault and the archive can still bridge', async ({}, info) => {
			const roots = rootsFor(info.outputPath('no-live-manifest'));
			await stagedReport(roots.staged);
			await monthlyBridge(roots.archive);
			if (refused) {
				mkdirSync(roots.live, { recursive: true });
				writeFileSync(path.join(roots.live, 'index.json'), 'not JSON');
			}
			const bound = bind(roots);
			try {
				const { result } = await captureWarnings(() => bound.reader.slice(ledger, span));
				expect(result).toMatchObject({
					state: 'ok', rows: [{ covers: stageDay, label: 'staged' }, { covers: archiveDay, label: 'archive' }],
					through: archiveDay,
					coverage: { issues: refused
						? [{ source: 'live', from: liveDay, to: liveDay, reason: 'index-unavailable' }] : [], liveGeneratedAt: null }
				});
			} finally { await bound.release(); }
		});
	}

	test('a failed live tail does not erase verified empty compact history', async ({}, info) => {
		const roots = rootsFor(info.outputPath('quiet-packed'));
		await buildRows(roots.staged, ledger, [{ covers: stageDay, rows: [] }]);
		await liveReport(roots.live, stageDay);
		unlinkSync(diskPath(roots.live, dayPath(liveDay)));
		const bound = bind(roots, { archiveEnabled: false });
		try {
			const { result } = await captureWarnings(() => bound.reader.slice(ledger, span));
			expect(result).toMatchObject({
				state: 'quiet', through: stageDay,
				coverage: {
					served: [{ from: stageDay, to: stageDay, source: 'staged' }],
					issues: [
						{ source: 'live', from: archiveDay, to: archiveDay, reason: 'day-unlisted' },
						{ source: 'live', from: liveDay, to: liveDay, reason: 'file-missing' }
					]
				}
			});
		} finally { await bound.release(); }
	});

	for (const cap of ['files', 'bytes', 'below archive size'] as const) {
		test(`keeps only the compact files that fit when the live tail exceeds the ${cap} cap`, async ({}, info) => {
			const roots = rootsFor(info.outputPath('budget'));
			await stagedReport(roots.staged);
			const monthBytes = await monthlyBridge(roots.archive);
			const liveLength = await liveReport(roots.live, archiveDay);
			const keepArchive = cap !== 'below archive size';
			const bound = bind(roots, cap === 'files' ? { maxFiles: 1 }
				: { maxBytes: keepArchive ? monthBytes + liveLength - 1 : monthBytes - 1 });
			try {
				const { result } = await captureWarnings(() => bound.reader.slice(ledger, span));
				expect(result).toMatchObject({
					state: 'ok', rows: [{ covers: stageDay, label: 'staged' },
						...(keepArchive ? [{ covers: archiveDay, label: 'archive' }] : [])],
					through: keepArchive ? archiveDay : stageDay,
					coverage: { issues: [
						...(keepArchive ? [] : [{ source: 'archive', from: archiveDay, to: archiveDay, reason: 'budget' }]),
						{ source: 'live', from: liveDay, to: liveDay, reason: 'budget' }
					] }
				});
				expect(parquetPaths(bound.archive)).toEqual(keepArchive ? [monthPath] : []);
				expect(parquetPaths(bound.live)).toEqual([]);
			} finally { await bound.release(); }
		});
	}

	test('the day cap and a coarser yearly pack leave named gaps without serving stale live rows', async ({}, info) => {
		const roots = rootsFor(info.outputPath('annual'));
		const stagedThrough = '2025-12-27';
		const lost = '2025-12-30';
		const archiveThrough = '2025-12-31';
		const next = '2026-01-01';
		await buildRows(roots.staged, ledger, [{ covers: stagedThrough, rows: [{ label: 'staged' }] }]);
		await buildRows(roots.archive, ledger, [{ covers: archiveThrough, rows: [{ label: 'archive daily' }] }]);
		const daily = diskPath(roots.archive, dataPath(configuredCatalog, ledger, 'daily', archiveThrough));
		const yearly = diskPath(roots.archive, dataPath(configuredCatalog, ledger, 'yearly', '2025'));
		mkdirSync(path.dirname(yearly), { recursive: true });
		writeFileSync(yearly, readFileSync(daily));
		writeFileSync(diskPath(roots.archive, indexPath(configuredCatalog, ledger, 'yearly')), JSON.stringify(
			compactIndex(ledger, 'yearly', [{ covers: '2025', rows: 1, bytes: statSync(yearly).size, lost_days: [lost], set_aside: 2 }])
		));
		writeLiveManifest(roots.live, { generated_at_utc: `${next}T01:00:00Z`, max_tail_days: 7, ledgers: {
			[ledger]: { compact_through: stagedThrough, days: [
				await writeLiveDay(roots.live, ledger, archiveThrough, [{ label: 'stale live' }]),
				await writeLiveDay(roots.live, ledger, next, [{ label: 'live' }], 1)
			] }
		} });
		const bound = bind(roots, { maxTailDays: 2 });
		try {
			const answer = await bound.reader.slice(ledger, { ...span, from: stagedThrough, to: next });
			expect(answer).toMatchObject({
				state: 'ok', rows: [{ covers: stagedThrough, label: 'staged' }, { covers: next, label: 'live' }],
				lostDays: [lost], setAside: { '2025': 2, [next]: 1 },
				coverage: { issues: [
					{ source: 'archive', from: '2025-12-28', to: '2025-12-29', reason: 'bridge-limit' },
					{ source: 'archive', from: archiveThrough, to: archiveThrough, reason: 'yearly-pack' }
				] }
			});
			expect(parquetPaths(bound.archive)).toEqual([]);
			expect(parquetPaths(bound.live)).toEqual([dayPath(next)]);
		} finally { await bound.release(); }
	});
});

test.describe('readLiveIndex contract validation', () => {
	function validPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
		return {
			version: LIVE_INDEX_STAMP,
			generated_at_utc: '2026-11-12T10:50:00Z',
			max_tail_days: 7,
			ledgers: {
				published: {
					compact_through: '2026-11-10',
					days: [
						{ covers: '2026-11-11', rows: 4, bytes: 1024, file_sha256: SHA_A, set_aside: 0 },
						{ covers: '2026-11-12', rows: 2, bytes: 900, file_sha256: SHA_B, set_aside: 1 }
					]
				}
			},
			...overrides
		};
	}

	test('accepts valid index, empty ledgers, and omitted optional fields', () => {
		const full = readLiveIndex(validPayload());
		expect('index' in full && full.index.ledgers.published?.days.map((d) => d.covers)).toEqual([
			'2026-11-11',
			'2026-11-12'
		]);

		const empty = readLiveIndex(validPayload({ ledgers: {} }));
		expect(empty).toEqual({
			index: {
				version: LIVE_INDEX_STAMP,
				generated_at_utc: '2026-11-12T10:50:00Z',
				max_tail_days: 7,
				ledgers: {}
			}
		});

		const minimal = readLiveIndex({
			generated_at_utc: '2026-11-12T10:50:00Z',
			max_tail_days: 1,
			ledgers: {
				seen: {
					days: [{ covers: '2026-11-12', rows: 1, bytes: 512, file_sha256: SHA_A }]
				}
			}
		});
		expect(minimal).toEqual({
			index: {
				version: LIVE_INDEX_STAMP,
				generated_at_utc: '2026-11-12T10:50:00Z',
				max_tail_days: 1,
				ledgers: {
					seen: {
						compact_through: null,
						days: [{ covers: '2026-11-12', rows: 1, bytes: 512, file_sha256: SHA_A, set_aside: 0 }]
					}
				}
			}
		});
	});

	test('reads every field of a produced live index without changing it', () => {
		const produced = LiveIndexSchema.parse({
			version: LIVE_INDEX_VERSION,
			generated_at_utc: '2026-11-12T10:50:00Z',
			max_tail_days: 7,
			ledgers: {
				published: {
					compact_through: '2026-11-10',
					days: [{ covers: '2026-11-11', rows: 4, bytes: 1024, file_sha256: SHA_A, set_aside: 1 }]
				}
			}
		});
		const record = produced.ledgers.published!;
		expect(Object.keys(produced).sort()).toEqual(Object.keys(LiveIndexSchema.shape).sort());
		expect(Object.keys(record).sort()).toEqual(Object.keys(LiveLedgerRecordSchema.shape).sort());
		expect(Object.keys(record.days[0]!).sort()).toEqual(Object.keys(LiveDayEntrySchema.shape).sort());
		expect(LIVE_INDEX_STAMP).toBe(LIVE_INDEX_VERSION);
		expect(readLiveIndex(JSON.parse(JSON.stringify(produced)))).toEqual({ index: produced });
	});

	test('refuses newer and older stamps explicitly', () => {
		expect(readLiveIndex(validPayload({ version: '2099-01-01' }))).toEqual({
			refused: { reason: 'newer', stamp: '2099-01-01' }
		});
		const older = readLiveIndex(validPayload({ version: '2026-11-28' }));
		expect(older).toMatchObject({ refused: { reason: 'unreadable' } });
	});

	test('refuses covers at or before compact_through, unsorted or duplicate days, bad sha256, and extra keys', () => {
		const cases: [string, Record<string, unknown>][] = [
			['covers equal to compact_through', validPayload({
				ledgers: { published: { compact_through: '2026-11-10', days: [{ covers: '2026-11-10', rows: 1, bytes: 100, file_sha256: SHA_A }] } }
			})],
			['covers before compact_through', validPayload({
				ledgers: { published: { compact_through: '2026-11-10', days: [{ covers: '2026-11-09', rows: 1, bytes: 100, file_sha256: SHA_A }] } }
			})],
			['unsorted days', validPayload({
				ledgers: { published: { compact_through: '2026-11-09', days: [
					{ covers: '2026-11-12', rows: 1, bytes: 100, file_sha256: SHA_B },
					{ covers: '2026-11-11', rows: 1, bytes: 100, file_sha256: SHA_A }
				] } }
			})],
			['duplicate days', validPayload({
				ledgers: { published: { compact_through: '2026-11-09', days: [
					{ covers: '2026-11-11', rows: 1, bytes: 100, file_sha256: SHA_A },
					{ covers: '2026-11-11', rows: 2, bytes: 200, file_sha256: SHA_B }
				] } }
			})],
			['empty days list', validPayload({
				ledgers: { published: { compact_through: '2026-11-10', days: [] } }
			})],
			['short file_sha256', validPayload({
				ledgers: { published: { compact_through: null, days: [{ covers: '2026-11-11', rows: 1, bytes: 100, file_sha256: 'abcd' }] } }
			})],
			['uppercase file_sha256', validPayload({
				ledgers: { published: { compact_through: null, days: [{ covers: '2026-11-11', rows: 1, bytes: 100, file_sha256: 'A'.repeat(64) }] } }
			})],
			['zero max_tail_days', validPayload({ max_tail_days: 0 })],
			['non-calendar generated_at_utc', validPayload({ generated_at_utc: '2026-02-30T10:00:00Z' })],
			['unexpected root key', validPayload({ extra: true })]
		];
		for (const [label, payload] of cases) {
			const reading = readLiveIndex(payload);
			expect('refused' in reading, label).toBe(true);
		}
	});
});

test.describe('Data explorer live telemetry overlay', () => {
	test('combines compacted 10Nov with live 11Nov and 12Nov in a single DuckDB query', async () => {
		const compactRoot = test.info().outputPath('compact');
		const liveRoot = test.info().outputPath('live');
		await buildRows(compactRoot, 'published', [
			{ covers: '2026-11-10', rows: [{ label: 'compact-10', count: 10 }] }
		]);
		const live11 = await writeLiveDay(liveRoot, 'published', '2026-11-11', [{ label: 'live-11', count: 11 }]);
		const live12 = await writeLiveDay(liveRoot, 'published', '2026-11-12', [{ label: 'live-12', count: 12 }]);
		writeLiveManifest(liveRoot, {
			version: LIVE_INDEX_STAMP,
			generated_at_utc: '2026-11-12T11:50:00Z',
			max_tail_days: 7,
			ledgers: { published: { compact_through: '2026-11-10', days: [live11, live12] } }
		});

		const engine = makeEngine();
		const compact = serveDir(compactRoot, COMPACT_PREFIX, 'state');
		const live = serveDir(liveRoot, LIVE_PREFIX, 'state/live');
		const compactKeeper = pageKeeper(compactBytes(COMPACT_PREFIX, compact.fetcher), engine.open, configuredCatalog);
		const liveKeeper = pageKeeper(liveBytes(LIVE_PREFIX, live.fetcher), engine.open, configuredCatalog);
		const question = questionReader(() => compactKeeper, engine.open, () => liveKeeper);
		const opts = {
			ledgers: ['published'],
			from: '2026-11-10',
			to: '2026-11-12',
			sql: 'SELECT covers, label, count FROM "published" ORDER BY covers',
			maxChars: 1000,
			maxRows: 20,
			maxFetchBytes: 10_000_000,
			maxFiles: 128
		};
		try {
			const cost = await question.cost(opts);
			expect(cost).toMatchObject({
				files: 3,
				readFrom: '2026-11-10',
				readTo: '2026-11-12',
				through: { published: '2026-11-12' },
				coverage: [
					{ ledger: 'published', source: 'compact', from: '2026-11-10', to: '2026-11-10' },
					{ ledger: 'published', source: 'live', from: '2026-11-11', to: '2026-11-12' }
				],
				liveDays: ['2026-11-11', '2026-11-12'],
				liveGeneratedAt: '2026-11-12T11:50:00Z'
			});

			const answer = await question.ask(opts);
			expect(answer).toMatchObject({
				state: 'ok',
				readFrom: '2026-11-10',
				readTo: '2026-11-12',
				coverage: cost.coverage,
				liveDays: ['2026-11-11', '2026-11-12'],
				liveGeneratedAt: '2026-11-12T11:50:00Z',
				rows: [
					{ covers: '2026-11-10', label: 'compact-10', count: '10' },
					{ covers: '2026-11-11', label: 'live-11', count: '11' },
					{ covers: '2026-11-12', label: 'live-12', count: '12' }
				]
			});
			expect(live.asked.every((req) => req.cache === 'no-store')).toBe(true);
		} finally {
			question.close();
			await compactKeeper.release();
			await liveKeeper.release();
		}
	});

	test('13Nov handoff race: compact 11Nov beats stale live 11Nov with zero duplicates', async () => {
		const compactRoot = test.info().outputPath('compact-handoff');
		const liveRoot = test.info().outputPath('live-handoff');
		await buildRows(compactRoot, 'published', [
			{ covers: '2026-11-10', rows: [{ origin: 'compact-10' }] },
			{ covers: '2026-11-11', rows: [{ origin: 'compact-11' }] }
		]);
		const staleLive11 = await writeLiveDay(liveRoot, 'published', '2026-11-11', [{ origin: 'stale-live-11' }]);
		const live12 = await writeLiveDay(liveRoot, 'published', '2026-11-12', [{ origin: 'live-12' }]);
		writeLiveManifest(liveRoot, {
			version: LIVE_INDEX_STAMP,
			generated_at_utc: '2026-11-12T23:50:00Z',
			max_tail_days: 7,
			ledgers: { published: { compact_through: '2026-11-10', days: [staleLive11, live12] } }
		});

		const engine = makeEngine();
		const compact = serveDir(compactRoot, COMPACT_PREFIX, 'state');
		const live = serveDir(liveRoot, LIVE_PREFIX, 'state/live');
		const compactKeeper = pageKeeper(compactBytes(COMPACT_PREFIX, compact.fetcher), engine.open, configuredCatalog);
		const liveKeeper = pageKeeper(liveBytes(LIVE_PREFIX, live.fetcher), engine.open, configuredCatalog);
		try {
			const answer = await readAsk(compactKeeper, {
				ledgers: ['published'],
				from: '2026-11-10',
				to: '2026-11-12',
				sql: 'SELECT covers, origin FROM "published" ORDER BY covers, origin',
				maxChars: 1000,
				maxRows: 20,
				maxFetchBytes: 10_000_000,
				maxFiles: 128
			}, liveKeeper);
			expect(answer).toMatchObject({
				state: 'ok',
				liveDays: ['2026-11-12'],
				rows: [
					{ covers: '2026-11-10', origin: 'compact-10' },
					{ covers: '2026-11-11', origin: 'compact-11' },
					{ covers: '2026-11-12', origin: 'live-12' }
				]
			});
			expect(live.asked.filter((req) => req.path.includes('2026/11/11.parquet'))).toEqual([]);
		} finally {
			await compactKeeper.release();
			await liveKeeper.release();
		}
	});

	test('404 on state/live/index.json degrades cleanly to compact-only without warnings', async () => {
		const compactRoot = test.info().outputPath('compact-404');
		const liveRoot = test.info().outputPath('live-404');
		await buildRows(compactRoot, 'published', [
			{ covers: '2026-11-10', rows: [{ label: 'compact-only' }] }
		]);

		const engine = makeEngine();
		const compact = serveDir(compactRoot, COMPACT_PREFIX, 'state');
		const live = serveDir(liveRoot, LIVE_PREFIX, 'state/live');
		const compactKeeper = pageKeeper(compactBytes(COMPACT_PREFIX, compact.fetcher), engine.open, configuredCatalog);
		const liveKeeper = pageKeeper(liveBytes(LIVE_PREFIX, live.fetcher), engine.open, configuredCatalog);
		try {
			const { result, warned } = await captureWarnings(() => readAsk(compactKeeper, {
				ledgers: ['published'],
				from: '2026-11-10',
				to: '2026-11-12',
				sql: 'SELECT covers, label FROM "published"',
				maxChars: 1000,
				maxRows: 20,
				maxFetchBytes: 10_000_000,
				maxFiles: 128
			}, liveKeeper));
			expect(warned).toEqual([]);
			expect(result).toMatchObject({
				state: 'ok',
				readFrom: '2026-11-10',
				readTo: '2026-11-10',
				liveDays: [],
				liveGeneratedAt: null,
				rows: [{ covers: '2026-11-10', label: 'compact-only' }]
			});
			expect(live.asked.map((req) => [req.path, req.status])).toEqual([['index.json', 404]]);
		} finally {
			await compactKeeper.release();
			await liveKeeper.release();
		}
	});

	test('malformed JSON, newer stamp, or non-404 error on state/live/index.json warns and reports unreachable', async () => {
		const compactRoot = test.info().outputPath('compact-bad-live');
		const liveRoot = test.info().outputPath('live-bad-live');
		await buildRows(compactRoot, 'published', [
			{ covers: '2026-11-10', rows: [{ label: 'compact-10' }] }
		]);

		const badCases: [string, { status: number; body?: Uint8Array } | 'throw'][] = [
			['malformed JSON', { status: 200, body: new TextEncoder().encode('{bad') }],
			['newer stamp', {
				status: 200,
				body: new TextEncoder().encode(JSON.stringify({
					version: '2099-01-01',
					generated_at_utc: '2026-11-12T10:00:00Z',
					max_tail_days: 7,
					ledgers: {}
				}))
			}],
			['HTTP 503', { status: 503 }],
			['network error', 'throw']
		];

		for (const [label, override] of badCases) {
			const engine = makeEngine();
			const compact = serveDir(compactRoot, COMPACT_PREFIX, 'state');
			const live = serveDir(liveRoot, LIVE_PREFIX, 'state/live', { 'index.json': override });
			const compactKeeper = pageKeeper(compactBytes(COMPACT_PREFIX, compact.fetcher), engine.open, configuredCatalog);
			const liveKeeper = pageKeeper(liveBytes(LIVE_PREFIX, live.fetcher), engine.open, configuredCatalog);
			try {
				const { result, warned } = await captureWarnings(() => readAsk(compactKeeper, {
					ledgers: ['published'],
					from: '2026-11-10',
					to: '2026-11-12',
					sql: 'SELECT * FROM "published"',
					maxChars: 1000,
					maxRows: 20,
					maxFetchBytes: 10_000_000,
					maxFiles: 128
				}, liveKeeper));
				expect(result, label).toEqual({ state: 'unreachable', ledger: null, at: '2026-11-10', fault: null });
				expect(warned.join(' '), label).toContain('[ledger]');
				expect(warned.join(' '), label).toContain('state/live/index.json');
				expect(live.asked.filter((req) => req.path.endsWith('.parquet')), label).toEqual([]);
			} finally {
				await compactKeeper.release();
				await liveKeeper.release();
			}
		}
	});

	test('uncompacted ledger answers from live days instead of missing and describes its columns', async () => {
		const compactRoot = test.info().outputPath('compact-empty');
		const liveRoot = test.info().outputPath('live-uncompacted');
		const live12 = await writeLiveDay(liveRoot, 'published', '2026-11-12', [
			{ title: 'First live story', words: 180 }
		], 2);
		writeLiveManifest(liveRoot, {
			version: LIVE_INDEX_STAMP,
			generated_at_utc: '2026-11-12T12:50:00Z',
			max_tail_days: 7,
			ledgers: { published: { compact_through: null, days: [live12] } }
		});

		const engine = makeEngine();
		const compact = serveDir(compactRoot, COMPACT_PREFIX, 'state');
		const live = serveDir(liveRoot, LIVE_PREFIX, 'state/live');
		const compactKeeper = pageKeeper(compactBytes(COMPACT_PREFIX, compact.fetcher), engine.open, configuredCatalog);
		const liveKeeper = pageKeeper(liveBytes(LIVE_PREFIX, live.fetcher), engine.open, configuredCatalog);
		try {
			const cols = await readColumns(compactKeeper, ['published'], '2026-11-10', '2026-11-12', 10_000_000, 128, liveKeeper);
			expect(cols.map((col) => col.name)).toEqual(['published.covers', 'published.title', 'published.words']);

			const answer = await readAsk(compactKeeper, {
				ledgers: ['published'],
				from: '2026-11-10',
				to: '2026-11-12',
				sql: 'SELECT covers, title, words FROM "published"',
				maxChars: 1000,
				maxRows: 20,
				maxFetchBytes: 10_000_000,
				maxFiles: 128
			}, liveKeeper);
			expect(answer).toMatchObject({
				state: 'ok',
				readFrom: '2026-11-12',
				readTo: '2026-11-12',
				cut: [{ ledger: 'published', before: '2026-11-12' }],
				liveDays: ['2026-11-12'],
				gaps: [{ ledger: 'published', lostDays: [], setAside: { '2026-11-12': 2 } }],
				rows: [{ covers: '2026-11-12', title: 'First live story', words: '180' }]
			});
		} finally {
			await compactKeeper.release();
			await liveKeeper.release();
		}
	});

	test('host-fingerprint omits job_seconds across combined compact and live views and preflight caps both together', async () => {
		const compactRoot = test.info().outputPath('compact-host');
		const liveRoot = test.info().outputPath('live-host');
		await buildRows(compactRoot, 'host-fingerprint', [
			{ covers: '2026-11-10', rows: [{ cores: 4, job_seconds: 12.5 }] }
		]);
		const live11 = await writeLiveDay(liveRoot, 'host-fingerprint', '2026-11-11', [
			{ cores: 8, job_seconds: 9.25 }
		]);
		writeLiveManifest(liveRoot, {
			version: LIVE_INDEX_STAMP,
			generated_at_utc: '2026-11-11T14:50:00Z',
			max_tail_days: 7,
			ledgers: { 'host-fingerprint': { compact_through: '2026-11-10', days: [live11] } }
		});

		const engine = makeEngine();
		const compact = serveDir(compactRoot, COMPACT_PREFIX, 'state');
		const live = serveDir(liveRoot, LIVE_PREFIX, 'state/live');
		const compactKeeper = pageKeeper(compactBytes(COMPACT_PREFIX, compact.fetcher), engine.open, configuredCatalog);
		const liveKeeper = pageKeeper(liveBytes(LIVE_PREFIX, live.fetcher), engine.open, configuredCatalog);
		try {
			const cost = await readAskCost(compactKeeper, ['host-fingerprint'], '2026-11-10', '2026-11-11', false, liveKeeper);
			expect(cost.files).toBe(2);

			const refused = await readAsk(compactKeeper, {
				ledgers: ['host-fingerprint'],
				from: '2026-11-10',
				to: '2026-11-11',
				sql: 'SELECT * FROM "host-fingerprint"',
				maxChars: 1000,
				maxRows: 20,
				maxFetchBytes: 10_000_000,
				maxFiles: 1
			}, liveKeeper);
			expect(refused).toEqual({ state: 'refused', because: { kind: 'too-many-files', files: 2, max: 1 } });
			expect(live.asked.filter((req) => req.path.endsWith('.parquet'))).toEqual([]);

			const cols = await readColumns(compactKeeper, ['host-fingerprint'], '2026-11-10', '2026-11-11', 10_000_000, 128, liveKeeper);
			expect(cols.map((col) => col.name)).toEqual(['host-fingerprint.covers', 'host-fingerprint.cores']);

			const answer = await readAsk(compactKeeper, {
				ledgers: ['host-fingerprint'],
				from: '2026-11-10',
				to: '2026-11-11',
				sql: 'SELECT * FROM "host-fingerprint" ORDER BY covers',
				maxChars: 1000,
				maxRows: 20,
				maxFetchBytes: 10_000_000,
				maxFiles: 128
			}, liveKeeper);
			expect(answer).toMatchObject({
				state: 'ok',
				columns: [
					{ name: 'covers', type: 'VARCHAR' },
					{ name: 'cores', type: 'BIGINT' }
				],
				rows: [
					{ covers: '2026-11-10', cores: '4' },
					{ covers: '2026-11-11', cores: '8' }
				]
			});
		} finally {
			await compactKeeper.release();
			await liveKeeper.release();
		}
	});

	test('Refresh drops cached state/live/index.json and live files so updated live data is fetched cleanly', async () => {
		const compactRoot = test.info().outputPath('compact-refresh');
		const liveRoot = test.info().outputPath('live-refresh');
		await buildRows(compactRoot, 'published', [
			{ covers: '2026-11-10', rows: [{ tag: 'compact-0' }] }
		]);
		const firstEntry = await writeLiveDay(liveRoot, 'published', '2026-11-11', [{ tag: 'live-v1' }]);
		writeLiveManifest(liveRoot, {
			version: LIVE_INDEX_STAMP,
			generated_at_utc: '2026-11-11T10:50:00Z',
			max_tail_days: 7,
			ledgers: { published: { compact_through: '2026-11-10', days: [firstEntry] } }
		});

		const engine = makeEngine();
		const compact = serveDir(compactRoot, COMPACT_PREFIX, 'state');
		const live = serveDir(liveRoot, LIVE_PREFIX, 'state/live');
		const opts = {
			ledgers: ['published'],
			from: '2026-11-11',
			to: '2026-11-11',
			sql: 'SELECT tag FROM "published"',
			maxChars: 1000,
			maxRows: 20,
			maxFetchBytes: 10_000_000,
			maxFiles: 128
		};

		const firstCompact = pageKeeper(compactBytes(COMPACT_PREFIX, compact.fetcher), engine.open, configuredCatalog);
		const firstLive = pageKeeper(liveBytes(LIVE_PREFIX, live.fetcher), engine.open, configuredCatalog);
		expect(await readAsk(firstCompact, opts, firstLive)).toMatchObject({
			state: 'ok',
			rows: [{ tag: 'live-v1' }]
		});

		const secondEntry = await writeLiveDay(liveRoot, 'published', '2026-11-11', [{ tag: 'live-v2' }]);
		expect(secondEntry.file_sha256).not.toBe(firstEntry.file_sha256);
		writeLiveManifest(liveRoot, {
			version: LIVE_INDEX_STAMP,
			generated_at_utc: '2026-11-11T11:50:00Z',
			max_tail_days: 7,
			ledgers: { published: { compact_through: '2026-11-10', days: [secondEntry] } }
		});

		// Same session retains cached state/live/index.json and live file.
		expect(await readAsk(firstCompact, opts, firstLive)).toMatchObject({
			state: 'ok',
			rows: [{ tag: 'live-v1' }]
		});
		expect(live.asked.filter((req) => req.path === 'index.json')).toHaveLength(1);

		await firstCompact.release();
		await firstLive.release();

		const nextCompact = pageKeeper(compactBytes(COMPACT_PREFIX, compact.fetcher), engine.open, configuredCatalog);
		const nextLive = pageKeeper(liveBytes(LIVE_PREFIX, live.fetcher), engine.open, configuredCatalog);
		try {
			expect(await readAsk(nextCompact, opts, nextLive)).toMatchObject({
				state: 'ok',
				liveGeneratedAt: '2026-11-11T11:50:00Z',
				rows: [{ tag: 'live-v2' }]
			});
			const parquetRequests = live.asked.filter((req) => req.path.endsWith('11.parquet'));
			expect(parquetRequests).toHaveLength(2);
			expect(parquetRequests[0]!.version).not.toBe(parquetRequests[1]!.version);
			expect(parquetRequests.every((req) => req.cache === 'no-store')).toBe(true);
		} finally {
			await nextCompact.release();
			await nextLive.release();
		}
	});

});
