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

import { describeLiveDays } from '../src/lib/console/explorer/days-read';
import { dropOwnedViews, readAsk, readAskCost } from '../src/lib/data/ask-reader';
import { configuredCatalog } from '../src/lib/data/configured-catalog';
import { nodeEngine } from '../src/lib/data/engine';
import { compactBytes, liveBytes, type Fetcher } from '../src/lib/data/fetched-bytes';
import { readColumns } from '../src/lib/data/ledger-columns';
import { LIVE_INDEX_STAMP, readLiveIndex, type LiveDayEntry, type LiveIndex } from '../src/lib/data/live-index';
import { pageKeeper, type EngineOpener } from '../src/lib/data/page-keeper';
import { questionReader } from '../src/lib/data/question-reader';
import { ledgerFolder } from '../src/lib/data/slice-reader';
import type { DateStamp, LedgerName } from '../src/lib/data/slice-shapes';
import { engineExtensionRepository } from '../src/lib/server/config';
import { buildRows, type BuiltCell } from './support/ledger-lifecycle';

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
	mount: 'state' | 'live',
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
		const live = serveDir(liveRoot, LIVE_PREFIX, 'live');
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
				liveDays: ['2026-11-11', '2026-11-12'],
				liveGeneratedAt: '2026-11-12T11:50:00Z'
			});

			const answer = await question.ask(opts);
			expect(answer).toMatchObject({
				state: 'ok',
				readFrom: '2026-11-10',
				readTo: '2026-11-12',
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
		const live = serveDir(liveRoot, LIVE_PREFIX, 'live');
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

	test('404 on live/index.json degrades cleanly to compact-only without warnings', async () => {
		const compactRoot = test.info().outputPath('compact-404');
		const liveRoot = test.info().outputPath('live-404');
		await buildRows(compactRoot, 'published', [
			{ covers: '2026-11-10', rows: [{ label: 'compact-only' }] }
		]);

		const engine = makeEngine();
		const compact = serveDir(compactRoot, COMPACT_PREFIX, 'state');
		const live = serveDir(liveRoot, LIVE_PREFIX, 'live');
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

	test('malformed JSON, newer stamp, or non-404 error on live/index.json warns and reports unreachable', async () => {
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
			const live = serveDir(liveRoot, LIVE_PREFIX, 'live', { 'index.json': override });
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
		const live = serveDir(liveRoot, LIVE_PREFIX, 'live');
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
		const live = serveDir(liveRoot, LIVE_PREFIX, 'live');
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

	test('Refresh drops cached live/index.json and live files so updated live data is fetched cleanly', async () => {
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
		const live = serveDir(liveRoot, LIVE_PREFIX, 'live');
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

		// Same session retains cached live/index.json and live file.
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

	test('describeLiveDays formats empty, single, contiguous, and non-contiguous live day sets', () => {
		expect(describeLiveDays(undefined)).toBe('');
		expect(describeLiveDays([])).toBe('');
		expect(describeLiveDays(['2026-11-12'])).toBe(
			'Includes provisional live data for 12 Nov 2026 (not yet compacted).'
		);
		expect(describeLiveDays(['2026-11-11', '2026-11-12'])).toBe(
			'Includes provisional live data for 11 Nov 2026 to 12 Nov 2026 (not yet compacted).'
		);
		expect(describeLiveDays(['2026-11-11', '2026-11-13'])).toBe(
			'Includes provisional live data for 11 Nov 2026, 13 Nov 2026 (not yet compacted).'
		);
	});
});
