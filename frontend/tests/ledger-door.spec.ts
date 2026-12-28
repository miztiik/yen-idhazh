import { expect, test } from '@playwright/test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { COMPACT_INDEX_STAMP, compactPeriods, readIndex, type CompactEntry, type Period } from '../src/lib/data/compact-index';
import { nodeEngine } from '../src/lib/data/engine';
import { compactBytes, fetchedBytes, type Fetcher } from '../src/lib/data/fetched-bytes';
import { createOwnedView, dropOwnedViews, readAsk, readAskCost } from '../src/lib/data/ask-reader';
import { parseLedgerCatalog } from '../src/lib/data/ledger-catalog';
import { readReach } from '../src/lib/data/ledger-reach';
import { pageKeeper, type ByteSource, type EngineOpener, type PageKeeper, type WantedFile } from '../src/lib/data/page-keeper';
import { daysBetween, filesFor, namesFile, newestFile, newestNamed } from '../src/lib/data/slice';
import { cellOf, rowsFor, SliceValueError, statementFor } from '../src/lib/data/slice-query';
import { dataPath as catalogDataPath, indexPath as catalogIndexPath, readSlice } from '../src/lib/data/slice-reader';
import { checkedRequest, LEDGER_FAULTS, SliceRequestError, type LedgerName, type PanelReadQuery, type SliceOptions, type SliceResult } from '../src/lib/data/slice-shapes';
import { engineExtensionRepository, explorerConfig } from '../src/lib/server/config';
import { diskBytes, reachFromDisk, sliceFromDisk } from '../src/lib/server/ledger-disk';
import { buildFeedLedgers, FEED_LEDGERS, stageFeedLedgers } from './support/feed-ledgers';
import { readColumns } from '../src/lib/data/ledger-columns';
import { configuredCatalog } from '../src/lib/data/configured-catalog';
import { buildLedger, buildRows, compactIndex } from './support/ledger-lifecycle';
import { questionReader } from '../src/lib/data/question-reader';
import { compactWriteReader } from '../src/lib/data/compact-file-writes';
import { preservesPanelReading } from '../src/lib/console/refresh-panel-queries';

/**
 * THE ORACLE for the query door: a request is answered through exactly the
 * files it needs, one file a day, and every way it can fail comes back as the
 * state a panel draws rather than as an error it has to inspect.
 *
 * The door is driven through its core and its disk entry point, never through
 * `ledger.ts`, which imports `$app/paths` and so cannot load in plain Node. A
 * browser page is a page keeper over the browser's byte source, made here the
 * way `ledger.ts` makes one. That byte source is exercised with recorded
 * responses: every request is
 * answered from the fixture files under `tests/fixtures/ledger-door/`, read
 * inside the test that asks, and a case that needs a 404, a short body, a
 * refused fetch or a different stamp says so by path. Nothing here touches the
 * network. The setup command prepares the engine's Parquet add-on in the shared
 * home cache before tests, and global setup refuses a missing cached file.
 *
 * The fixture holds a monthly file for 2026-08, daily files for 2026-08-31,
 * 09-01, 09-02 and 09-05, a zero-row day on 09-03, and a hole on 09-04.
 * 2026-08-31 is named by both indexes, and the two files hold different jobs for
 * it, so a reader that opens both, or the wrong one, returns a row it should not.
 * A second root holds the same August and September packed into one year file,
 * one row group a month, under a yearly index and one zero-row day in 2027. Each
 * root carries all three indexes, as the compaction writes them: the first
 * root's yearly index and the second root's monthly index name nothing.
 *
 * A period with no file is the fixture rewritten inside the test that asks: the
 * zero-row day recorded `empty` and the hole recorded `lost`, as the packing now
 * records them, or a day the month or the year file holds no row for listed in
 * that entry's `lost_days`.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.resolve(here, '..', '..', 'tests', 'fixtures', 'ledger-door');
const STATE = path.join(FIXTURE, 'state');
const YEAR_STATE = path.join(FIXTURE, 'year-state');
const LEDGER = 'host-fingerprint' as const;
const indexPath = (ledger: LedgerName, period: Period): string => catalogIndexPath(configuredCatalog, ledger, period);
const dataPath = (ledger: LedgerName, period: Period, covers: string): string => catalogDataPath(configuredCatalog, ledger, period, covers);
const PREFIX = 'https://pages.test/yen-idhazh';
const DAILY_INDEX = indexPath(LEDGER, 'daily');
const MONTHLY_INDEX = indexPath(LEDGER, 'monthly');
const YEARLY_INDEX = indexPath(LEDGER, 'yearly');
const resolver = createRequire(import.meta.url);
const locate = (specifier: string): string => resolver.resolve(specifier);

test('request outcome structs cross the query door as JSON while older columns remain unknown', async ({}, info) => {
	const root = info.outputPath('request-health');
	const earlier = '2026-12-27', current = '2026-12-28';
	const outcomes = [{ http_status: 403, failure_code: 'http', count: 2 }];
	await buildRows(root, 'feed-health-state', [
		{ covers: earlier, rows: [{ date: earlier, feed_id: 'one', article_requests: 2 }] },
		{ covers: current, rows: [{ date: current, feed_id: 'one', publisher_id: 'recorded-publisher',
			article_requests: 2, article_request_outcomes: outcomes }] }
	]);
	const answer = await sliceFromDisk(root, 'feed-health-state', {
		from: earlier, to: current, columns: ['date', 'article_requests', 'publisher_id', 'article_request_outcomes']
	});
	expect(answer.state).toBe('ok');
	expect(answer.rows.find((row) => row.date === earlier)).toMatchObject({
		article_requests: 2, publisher_id: null, article_request_outcomes: null
	});
	const latest = answer.rows.find((row) => row.date === current);
	expect(latest?.publisher_id).toBe('recorded-publisher');
	expect(JSON.parse(String(latest?.article_request_outcomes))).toEqual(outcomes);
});

test('compact evidence ranks the real coarse footer clock, checks the file budget, and never opens a daily or empty period', async () => {
	const catalog = parseLedgerCatalog({ families: [{
		name: LEDGER, lifecycle_status: 'active', description: 'Recorded hosts', onboarded: '2026-08-01',
		ledgers: [{ name: LEDGER, grain: 'raw-and-compact', prefix: [LEDGER], publish_to_data_explorer: true }]
	}, {
		name: 'pages-publications', lifecycle_status: 'active', description: 'Page builds', onboarded: '2026-08-01',
		ledgers: [{ name: 'pages-publications', grain: 'raw-and-compact', prefix: ['pages-publications'], publish_to_data_explorer: true }]
	}] });
	const source = recorded({ [YEARLY_INDEX]: { status: 404 } });
	const engine = counted();
	const keeper = pageKeeper(fetchedBytes(PREFIX, source.fetcher), engine.open, catalog);
	try {
		const reader = compactWriteReader(keeper, false);
		const options = { presets: [1, 7, 90], maxFiles: 1, maxBytes: 1_000_000 };
		const { monthly, yearly } = reader.activity(options);
		expect(await monthly).toMatchObject({
			period: 'monthly', candidates: 1, issues: [], notPacked: ['pages-publications'], writes: [{
				ledger: LEDGER, period: 'monthly', covers: '2026-08', writtenAt: 1790620268518,
				job: 'run-tasks', rows: 3, bytes: 13_639, inputs: 2
			}]
		});
		expect(await yearly).toMatchObject({ period: 'yearly', candidates: 0, omitted: false, writes: [], issues: [{
			message: `${LEDGER}: yearly.json is missing from the compact indexes.`, retryable: false
		}] });
		expect(source.asked.some(({ path }) => path.includes('/daily/') && path.endsWith('.parquet'))).toBe(false);
		expect(engine.registered).toHaveLength(1);
	} finally { await keeper.release(); }
	const year = recorded({}, YEAR_STATE);
	const yearKeeper = pageKeeper(fetchedBytes(PREFIX, year.fetcher), engine.open, catalog);
	try {
		const { monthly, yearly } = compactWriteReader(yearKeeper, false).activity({
			presets: [1, 7, 90], maxFiles: 1, maxBytes: 1_000_000
		});
		expect(await monthly).toMatchObject({ period: 'monthly', candidates: 0, omitted: false, writes: [] });
		expect(await yearly).toMatchObject({
			period: 'yearly', candidates: 1, omitted: false, writes: [{ covers: '2026', writtenAt: 1790770662854 }]
		});
	} finally { await yearKeeper.release(); }
});

test('range-only compact asks do not replace a missing range capability with whole files', async () => {
	const engine = counted();
	const source = recorded();
	const keeper = pageKeeper(fetchedBytes(PREFIX, source.fetcher), engine.open, configuredCatalog);
	try {
		const { monthly } = compactWriteReader(keeper, true).activity({
			presets: [1, 7, 90], maxFiles: 4, maxBytes: 1_000_000
		});
		expect((await monthly).writes).toEqual([]);
		expect(source.asked.every(({ path }) => path.endsWith('.json'))).toBeTruthy();
		expect(engine.registered).toEqual([]);
	} finally { await keeper.release(); }
});

test('the recovery projection carries the native list as JSON using the scalar row door', async ({}, info) => {
	const db = await nodeEngine(locate, engineExtensionRepository());
	const output = info.outputPath('recovered.parquet');
	const safeOutput = output.replaceAll('\\', '/').replaceAll("'", "''");
	mkdirSync(path.dirname(output), { recursive: true });
	await db.rows(`COPY (SELECT '2026-11-15' AS "date", [{'note': 'reopened-month', 'subject': '2026-09'}] AS recovered)
		TO '${safeOutput}' (FORMAT PARQUET)`, []);
	const file = await db.register(new Uint8Array(readFileSync(output)));
	try {
		const span = { from: '2026-11-15', to: '2026-11-15', columns: ['recovered'], where: [] };
		expect(await rowsFor(db, [file], span, span.to, () => {}, undefined, 'recovered')).toEqual([
			{ recovered: '[{"note":"reopened-month","subject":"2026-09"}]' }
		]);
	} finally { await db.drop([file]); }
});

test('both query doors expose one native serving column across old and new files', async ({}, info) => {
	const db = await nodeEngine(locate, engineExtensionRepository());
	const native = 'llamacpp:prompt_tokens_total';
	const files: string[] = [];
	const job = "operator's note?";
	try {
		for (const [day, column, tokens] of [
			['2026-12-09', 'server_prompt_tokens', 0], ['2026-12-10', native, 42]
		] as const) {
			const output = info.outputPath(`${day}.parquet`);
			const safeOutput = output.replaceAll('\\', '/').replaceAll("'", "''");
			mkdirSync(path.dirname(output), { recursive: true });
			await db.rows(`COPY (SELECT '${day}' AS "date", ${tokens} AS "${column}",
				'operator''s note?' AS job) TO '${safeOutput}' (FORMAT PARQUET)`, []);
			files.push(await db.register(new Uint8Array(readFileSync(output))));
		}
		const span: Required<SliceOptions> = {
			from: '2026-12-09', to: '2026-12-10', columns: [native],
			where: [{ column: 'job', op: 'in', value: [job, 'another job'] }]
		};
		const expected = [{ [native]: 0 }, { [native]: 42 }];
		const reads: PanelReadQuery[] = [];
		expect(await rowsFor(db, files, span, span.to, () => {}, undefined, undefined, undefined, 'task-performance',
			(read) => reads.push(read)))
			.toEqual(expected);
		await createOwnedView(db, 'task-performance', files.map(name => ({ name, window: null })), false);
		expect(reads).toHaveLength(1);
		expect(reads[0].sql).toContain('FROM "task-performance"');
		expect(reads[0].sql).toContain('"job" IN (\'operator\'\'s note?\', \'another job\')');
		expect(await db.rows(reads[0].sql, [])).toEqual(expected);
	} finally {
		await dropOwnedViews(db);
		await db.drop(files);
	}
});

test('both query doors cut a planner ledger, whose rows carry no covers, on their date', async ({}, info) => {
	const db = await nodeEngine(locate, engineExtensionRepository());
	const files: string[] = [];
	try {
		for (const [at, rows] of [
			`('2026-12-01', 'a'), ('2026-12-02', 'b')`, `('2026-12-03', 'c'), ('2026-12-04', 'd')`
		].entries()) {
			const output = info.outputPath(`planner-${at}.parquet`);
			const safeOutput = output.replaceAll('\\', '/').replaceAll("'", "''");
			mkdirSync(path.dirname(output), { recursive: true });
			await db.rows(`COPY (SELECT * FROM (VALUES ${rows}) t("date", "feed_id")) TO '${safeOutput}' (FORMAT PARQUET)`, []);
			files.push(await db.register(new Uint8Array(readFileSync(output))));
		}
		const span = { from: '2026-12-02', to: '2026-12-03', columns: ['feed_id'], where: [] };
		const columns = new Set(['date', 'feed_id']);
		const inputs = [
			{ name: files[0]!, spans: [{ from: span.from, to: span.from }], columns },
			{ name: files[1]!, spans: [{ from: span.to, to: span.to }], columns }
		];
		const expected = [{ feed_id: 'b' }, { feed_id: 'c' }];
		expect(await rowsFor(db, inputs, span, span.to, () => {})).toEqual(expected);
		await createOwnedView(db, 'feed-health-state', inputs.map(({ name, spans }) => ({ name, window: spans[0]! })), false);
		expect(await db.rows('SELECT "feed_id" FROM "feed-health-state" ORDER BY 1', [])).toEqual(expected);
	} finally {
		await dropOwnedViews(db);
		await db.drop(files);
	}
});

test('a panel reread forgets only its named indexes and failed files', async () => {
	const far = dataPath(LEDGER, 'daily', '2026-09-02');
	const otherIndex = indexPath('item-health', 'daily');
	const rules: Record<string, Rule> = { [far]: { status: 404 }, [otherIndex]: { status: 404 } };
	const source = recorded(rules);
	const engine = counted();
	const kept = freshPage(source.fetcher, engine);
	const selection: SliceOptions = { from: '2026-09-01', to: '2026-09-02', columns: ['job'] };
	try {
		await kept.index(otherIndex);
		expect((await readSlice(kept, LEDGER, { ...selection, to: selection.from })).state).toBe('ok');
		expect((await readSlice(kept, LEDGER, selection)).state).toBe('unreachable');
		delete rules[far];
		kept.recheck([DAILY_INDEX], `compact/${LEDGER}/`);
		expect((await readSlice(kept, LEDGER, selection)).state).toBe('ok');
		await kept.index(otherIndex);
		const visits = (path: string) => source.asked.filter((ask) => ask.path === path).length;
		expect(visits(DAILY_INDEX)).toBe(2);
		expect(visits(otherIndex)).toBe(1);
		expect(visits(far)).toBe(2);
		expect(visits(dataPath(LEDGER, 'daily', '2026-09-01'))).toBe(1);
	} finally { await kept.release(); }
});

test('a panel reread keeps the displayed file-backed answer if native gaps grow within the same dates', async () => {
	const kept = freshPage(recorded().fetcher);
	const range: SliceOptions = { from: '2026-09-01', to: '2026-09-02', columns: ['job'] };
	try {
		const displayed = await readSlice(kept, LEDGER, range);
		if (displayed.state !== 'ok') throw new Error('Expected the fixture to supply rows for both days.');
		expect(preservesPanelReading({ ...displayed, lostDays: [range.to] }, displayed, range.to)).toBe(false);
		const period = '2026-09';
		const knownGap = { ...displayed, setAside: { [period]: 1 } };
		expect(preservesPanelReading({ ...displayed, setAside: { [period]: 2 } }, knownGap, range.to)).toBe(false);
		expect(preservesPanelReading(knownGap, knownGap, range.to)).toBe(true);
		expect(preservesPanelReading(displayed, knownGap, range.to)).toBe(true);
	} finally { await kept.release(); }
});

test('native SQL discovery, not saved hints, selects consented compact dependencies', async () => {
	const response = recorded();
	const engine = counted();
	const keeper = pageKeeper(compactBytes(PREFIX, response.fetcher), engine.open, configuredCatalog);
	const question = questionReader(() => keeper, engine.open);
	const options = { ledgers: ['not-a-selection'], from: '2026-09-01', to: '2026-09-01', sql: '', maxChars: 2000, maxRows: 10, maxFetchBytes: 100_000_000, maxFiles: 128 };
	try {
		const clockExample = explorerConfig().examples.find((example) => example.id === 'feeds-gone-quiet')!;
		const clocks = ['2026-10-23T00:45:05Z', '2026-10-23T00:45:05.123Z'];
		const measured = await (await engine.open()).rows(
			`WITH "feed-health" AS (SELECT 'clock-fixture' AS feed_id, 'transient' AS outcome, checked_at FROM (VALUES (?), (?)) t(checked_at))
			 SELECT epoch_ms(latest_recorded_lower_bound_utc) AS lower_bound_ms FROM (${clockExample.sql}) measured`,
			clocks
		);
		expect(String(measured[0]?.lower_bound_ms)).toBe(String(Date.parse(clocks[1]!)));
		for (const [sql, rows] of [
			['WITH x AS (SELECT * FROM "host-fingerprint") SELECT count(*) AS rows FROM x a JOIN (SELECT * FROM "HOST-FINGERPRINT") b ON true', '9'],
			['SELECT count(*) AS rows FROM "host-fingerprint" h -- FROM nonexistent', '3'],
			['SELECT count(*) AS rows FROM "host-fingerprint" WHERE \'FROM nonexistent\' IS NOT NULL', '3']
		]) {
			expect(await question.ask({ ...options, sql })).toMatchObject({ state: 'ok', rows: [{ rows }] });
		}
		expect(await question.ask({ ...options, sql: "SELECT 'FROM unknown' AS text" })).toMatchObject({ state: 'ok', rows: [{ text: 'FROM unknown' }] });
		const before = response.asked.length;
		expect(await question.ask({ ...options, sql: 'SELECT * FROM "no-such-ledger"' })).toMatchObject({ state: 'refused', because: { kind: 'engine-error', message: expect.stringContaining('import its local Parquet file again') } });
		expect(response.asked.length).toBe(before);
		for (const sql of [
			'SELECT * FROM other."host-fingerprint"',
			'WITH x AS (SELECT * FROM other."host-fingerprint") SELECT * FROM x',
			'DESCRIBE SELECT * FROM other."host-fingerprint"',
			'SUMMARIZE SELECT * FROM other."host-fingerprint"',
			'EXPLAIN (FORMAT JSON) SELECT * FROM other."host-fingerprint"'
		]) {
			expect(await question.ask({ ...options, sql })).toMatchObject({ state: 'refused', because: { message: expect.stringContaining('unavailable schema') } });
			expect(response.asked.length).toBe(before);
		}
		for (const sql of ['DESCRIBE SELECT 1 AS n', 'SUMMARIZE SELECT 1 AS n', 'EXPLAIN SELECT 1 AS n', 'EXPLAIN /* select ignored */ ANALYZE SELECT 1 AS n']) {
			expect(await question.ask({ ...options, sql })).toMatchObject({ state: 'ok' });
		}
		expect(await (await engine.open()).rows("SELECT table_name FROM information_schema.views WHERE table_name = 'host-fingerprint'", [])).toEqual([]);
	} finally { question.close(); await keeper.release(); }
});

test('SQL dependency validation refuses every disabled reference before any index or Parquet read', async () => {
	const raw = JSON.parse(readFileSync(path.resolve('..', 'config', 'ledgers.json'), 'utf8'));
	for (const family of raw.families) for (const entry of family.ledgers) if (entry.name === LEDGER) entry.publish_to_data_explorer = false;
	const response = recorded();
	const engine = counted();
	const keeper = pageKeeper(compactBytes(PREFIX, response.fetcher), engine.open, parseLedgerCatalog(raw));
	const question = questionReader(() => keeper, engine.open);
	const opts = { ledgers: [], from: '2026-09-01', to: '2026-09-01', sql: 'WITH x AS (SELECT * FROM "host-fingerprint") SELECT * FROM x CROSS JOIN published', maxChars: 1000, maxRows: 10, maxFetchBytes: 100_000, maxFiles: 128 };
	expect(await question.ask(opts)).toMatchObject({ state: 'refused', because: { message: expect.stringContaining('not enabled') } });
	expect(response.asked).toEqual([]);
	question.close();
	await keeper.release();
});

test('local Parquet has real columns and values without ledger metadata, and leaves no engine files or views', async () => {
	const bytes = new Uint8Array(readFileSync(path.resolve('..', 'tests', 'fixtures', 'parquet', 'local-sales.parquet')));
	const file = new File([bytes], 'not an engine path; "sales".parquet');
	const engine = counted();
	const response = recorded();
	const keeper = pageKeeper(compactBytes(PREFIX, response.fetcher), engine.open, parseLedgerCatalog({ families: [] }));
	const question = questionReader(() => keeper, engine.open);
	const opts = { ledgers: ['published'], from: '2026-09-01', to: '2026-09-01', sql: 'SELECT * FROM local_1 ORDER BY units', maxChars: 1000, maxRows: 10, maxFetchBytes: bytes.length * 2, maxFiles: 2 };
	try {
		await expect(question.importFile(file, bytes.length - 1, 2)).rejects.toThrow('at most');
		await expect(question.importFile(new File(['not parquet'], 'bad.parquet'), bytes.length * 2, 2)).rejects.toThrow('PAR1');
		await expect(question.importFile(new File(['PAR1brokenPAR1'], 'broken.parquet'), bytes.length * 2, 2)).rejects.toThrow();
		const table = await question.importFile(file, bytes.length * 2, 2);
		expect(table).toMatchObject({ alias: 'local_1', filename: file.name, columns: [{ name: 'product', type: 'VARCHAR' }, { name: 'units', type: 'BIGINT' }, { name: 'note', type: 'VARCHAR' }] });
		await expect(question.importFile(file, bytes.length * 2, 1)).rejects.toThrow('limit is 1');
		await expect(question.importFile(file, bytes.length, 2)).rejects.toThrow('at most');
		expect(await question.cost(opts)).toMatchObject({ files: 1, bytes: bytes.length, ledgers: [], locals: ['local_1'], readFrom: null, readTo: null });
		expect(await question.ask({ ...opts, maxFetchBytes: bytes.length - 1 })).toMatchObject({ state: 'refused', because: { kind: 'over-ceiling' } });
		expect(await question.ask(opts)).toMatchObject({ state: 'ok', rows: [{ product: 'tea', units: '2', note: '<script>not executable</script>' }, { product: 'coffee', units: '3', note: null }] });
		expect(await question.ask({ ...opts, sql: 'WITH sales AS (SELECT * FROM "local_1") SELECT sum(a.units) AS units FROM sales a JOIN local_1 b ON a.product = b.product' })).toMatchObject({ state: 'ok', rows: [{ units: '5' }] });
		expect(response.asked).toEqual([]);
		expect(engine.registered.every((name) => name.startsWith('door/'))).toBe(true);
		expect([...engine.dropped].sort()).toEqual([...engine.registered].sort());
		const db = await engine.open();
		expect(await db.rows("SELECT table_name FROM information_schema.views WHERE table_name = 'local_1'", [])).toEqual([]);
		const sibling = questionReader(() => keeper, engine.open);
		expect(await sibling.ask(opts)).toMatchObject({ state: 'refused', because: { message: expect.stringContaining('not available') } });
		await question.removeFile(table.alias);
		expect(question.localTables()).toEqual([]);
		expect(await question.ask(opts)).toMatchObject({ state: 'refused', because: { message: expect.stringContaining('not available') } });
		expect((await question.importFile(file, bytes.length, 1)).alias).toBe('local_2');
		question.close();
		expect(question.localTables()).toEqual([]);
		await expect(question.importFile(file, bytes.length, 1)).rejects.toThrow('session ended');
	} finally { question.close(); await keeper.release(); }
});

test('SQL joins local and compact tables under combined preflight, without filtering local rows by ledger dates', async () => {
	const bytes = new Uint8Array(readFileSync(path.resolve('..', 'tests', 'fixtures', 'parquet', 'local-sales.parquet')));
	const engine = counted();
	const response = recorded();
	const keeper = pageKeeper(compactBytes(PREFIX, response.fetcher), engine.open, configuredCatalog);
	const question = questionReader(() => keeper, engine.open);
	const opts = { ledgers: [], from: '2026-09-01', to: '2026-09-01', sql: 'SELECT sum(l.units) AS units FROM local_1 l CROSS JOIN "host-fingerprint" h', maxChars: 1000, maxRows: 10, maxFetchBytes: 100_000_000, maxFiles: 1 };
	try {
		await question.importFile(new File([bytes], 'sales.parquet'), opts.maxFetchBytes, opts.maxFiles);
		expect(await question.ask(opts)).toMatchObject({ state: 'refused', because: { kind: 'too-many-files' } });
		expect(response.asked.filter((one) => one.path.endsWith('.parquet'))).toEqual([]);
		expect(await question.ask({ ...opts, maxFiles: 128 })).toMatchObject({ state: 'ok', rows: [{ units: '15' }] });
	} finally { question.close(); await keeper.release(); }
});

test('compact index absence, partial sets, malformed data and identity failures remain distinct', async () => {
	const opts = { ledgers: [LEDGER], from: '2026-09-01', to: '2026-09-01', sql: 'SELECT * FROM "host-fingerprint"', maxChars: 1000, maxRows: 10, maxFetchBytes: 100_000_000, maxFiles: 128 };
	const absent = Object.fromEntries([DAILY_INDEX, MONTHLY_INDEX, YEARLY_INDEX].map((file) => [file, { status: 404 } as Answer]));
	const all = recorded(absent);
	expect(await readAsk(freshPage(all.fetcher), opts)).toEqual({ state: 'missing', ledger: LEDGER });
	expect(all.asked.map((one) => one.path).sort()).toEqual([DAILY_INDEX, MONTHLY_INDEX, YEARLY_INDEX].sort());
	for (const rules of [
		{ [DAILY_INDEX]: { status: 404 } },
		{ [MONTHLY_INDEX]: { status: 404 } },
		{ [YEARLY_INDEX]: { status: 200, body: new TextEncoder().encode('{') } },
		{ [YEARLY_INDEX]: { status: 200, body: encoded(compactIndex('seen', 'yearly', [])) } },
		{ [MONTHLY_INDEX]: { status: 200, body: encoded(compactIndex(LEDGER, 'daily', [])) } }
	] satisfies Record<string, Rule>[]) {
		const response = recorded(rules);
		const answer = await warnings(() => readAsk(freshPage(response.fetcher), opts));
		expect(answer.result).toMatchObject({ state: 'unreachable', ledger: LEDGER, fault: 'index-missing' });
		expect(answer.warned.join(' ')).toContain(Object.keys(rules)[0]);
		expect(response.asked.filter((one) => one.path.endsWith('.parquet'))).toEqual([]);
	}
});

test('consent is checked before metadata or automatic columns are fetched', async () => {
	const raw = JSON.parse(readFileSync(path.resolve('..', 'config', 'ledgers.json'), 'utf8'));
	for (const family of raw.families) for (const entry of family.ledgers) entry.publish_to_data_explorer = false;
	const catalog = parseLedgerCatalog(raw);
	const response = recorded();
	const keeper = pageKeeper(compactBytes(PREFIX, response.fetcher), counted().open, catalog);
	const options = { ledgers: [LEDGER], from: '2026-09-01', to: '2026-09-01', sql: 'SELECT 1', maxChars: 100, maxRows: 10, maxFetchBytes: 100_000, maxFiles: 128 };
	expect(await readAsk(keeper, options)).toEqual({ state: 'refused', because: { kind: 'ledger-not-enabled', ledger: LEDGER } });
	expect(await readColumns(keeper, [LEDGER], options.from, options.to, options.maxFetchBytes, options.maxFiles)).toEqual([]);
	expect(response.asked).toEqual([]);
});

test('one shared file cap counts unique candidates including an empty-view source before any data read', async () => {
	const root = test.info().outputPath('state');
	await buildLedger(root, { ledger: LEDGER, pinned: '2030-06-15', days: [{ ago: 0, rows: 1 }, { ago: 1, rows: 1 }] });
	await buildLedger(root, { ledger: 'seen', pinned: '2030-06-10', days: [{ ago: 0, rows: 1 }] });
	const response = recorded({}, root);
	const engine = counted();
	const keeper = pageKeeper(compactBytes(PREFIX, response.fetcher), engine.open, configuredCatalog);
	const options = { ledgers: [LEDGER, 'seen', LEDGER], from: '2030-06-14', to: '2030-06-15', sql: 'SELECT count(*) AS rows, (SELECT count(*) FROM seen) AS empty_rows FROM "host-fingerprint"', maxChars: 1000, maxRows: 10, maxFetchBytes: 100_000, maxFiles: 2 };
	try {
		expect(await readAskCost(keeper, options.ledgers, options.from, options.to)).toMatchObject({ files: 3 });
		expect(await readAsk(keeper, options)).toEqual({ state: 'refused', because: { kind: 'too-many-files', files: 3, max: 2 } });
		expect(await readColumns(keeper, options.ledgers, options.from, options.to, options.maxFetchBytes, options.maxFiles)).toEqual([]);
		expect(response.asked.filter((one) => one.path.endsWith('.parquet'))).toEqual([]);
		expect((await readColumns(keeper, options.ledgers, options.from, options.to, options.maxFetchBytes, 3)).length).toBeGreaterThan(0);
		expect(await readAsk(keeper, { ...options, maxFiles: 3 })).toMatchObject({ state: 'ok', rows: [{ rows: '2', empty_rows: '0' }] });
		expect(response.asked.filter((one) => one.path.endsWith('.parquet'))).toHaveLength(3);
		expect(response.asked.filter((one) => one.path.endsWith('.json')).every((one) => one.cache === 'no-store')).toBe(true);
		expect(response.asked.filter((one) => one.path.endsWith('.parquet')).every((one) => one.cache === 'default')).toBe(true);
	} finally {
		await dropOwnedViews(await engine.open());
		await keeper.release();
	}
});

test('a fresh compact session reads changed same-size rows and removes views absent from its new catalog', async () => {
	const root = test.info().outputPath('state');
	const raw = JSON.parse(readFileSync(path.resolve('..', 'config', 'ledgers.json'), 'utf8'));
	raw.families[0].ledgers.push({
		name: 'runtime-old', prefix: ['feed-ingest-plan', 'runtime-old'], grain: 'raw-and-compact',
		publish_to_data_explorer: true, suffix: null
	});
	const oldCatalog = parseLedgerCatalog(raw);
	await buildLedger(root, { ledger: 'runtime-old', catalog: oldCatalog, pinned: '2030-06-15', days: [{ ago: 0, rows: 1 }] });
	const built = { ledger: LEDGER, pinned: '2030-06-15', days: [{ ago: 0, rows: 1 }] };
	await buildLedger(root, { ...built, columns: { cores: 4 } });
	const file = path.join(root, 'compact', LEDGER, 'daily', '2030', '06', '15.parquet');
	const firstBytes = readFileSync(file);
	const response = recorded({}, root);
	const engine = counted();
	const first = pageKeeper(compactBytes(PREFIX, response.fetcher), engine.open, oldCatalog);
	const options = { ledgers: [LEDGER, 'runtime-old'], from: built.pinned, to: built.pinned, sql: 'SELECT cores FROM "host-fingerprint"', maxChars: 1000, maxRows: 10, maxFetchBytes: 100_000, maxFiles: 128 };
	expect(await readAsk(first, options)).toMatchObject({ state: 'ok', rows: [{ cores: '4' }] });
	const replacement = test.info().outputPath('replacement');
	await buildLedger(replacement, { ...built, columns: { cores: 9 } });
	writeFileSync(file, readFileSync(path.join(replacement, 'compact', LEDGER, 'daily', '2030', '06', '15.parquet')));
	const nextBytes = readFileSync(file);
	expect(nextBytes.byteLength).toBe(firstBytes.byteLength);
	expect(nextBytes.equals(firstBytes)).toBe(false);
	// Within a session the old indexes and registered bytes remain one reading.
	expect(await readAsk(first, options)).toMatchObject({ state: 'ok', rows: [{ cores: '4' }] });
	await first.release();
	expect(await (await engine.open()).rows("SELECT table_name FROM information_schema.views WHERE table_name = 'runtime-old'", [])).toEqual([{ table_name: 'runtime-old' }]);
	const second = pageKeeper(compactBytes(PREFIX, response.fetcher), engine.open, configuredCatalog);
	try {
		expect(await readAsk(second, { ...options, ledgers: [LEDGER] })).toMatchObject({ state: 'ok', rows: [{ cores: '9' }] });
		expect(await (await engine.open()).rows("SELECT table_name FROM information_schema.views WHERE table_name = 'runtime-old'", [])).toEqual([]);
		const requests = response.asked.filter((one) => one.path.endsWith('15.parquet') && one.path.includes(LEDGER));
		expect(requests).toHaveLength(2);
		expect(requests.every((one) => one.cache === 'default')).toBe(true);
	} finally {
		await dropOwnedViews(await engine.open());
		await second.release();
	}
});

type Answer = { status: number; body?: Uint8Array } | 'throw';
type Rule = Answer | ((onDisk: Uint8Array) => Answer);

interface Asked {
	url: string;
	path: string;
	version: string | null;
	cache: RequestCache | undefined;
	priority: RequestPriority | undefined;
	headers: Record<string, string>;
	/** What the recorded response answered: a status, or a fetch that threw. */
	answered: number | 'throw';
}

const trackedEngines = new Set<Awaited<ReturnType<EngineOpener>>>();
test.afterEach(async () => {
	for (const engine of trackedEngines) await dropOwnedViews(engine);
	trackedEngines.clear();
});

/** Answers from the files under `state`, the first fixture root unless named, unless `rules` names the path. */
function recorded(rules: Record<string, Rule> = {}, state: string = STATE, prefix = PREFIX): { fetcher: Fetcher; asked: Asked[] } {
	const asked: Asked[] = [];
	const root = `${prefix}/state/`;
	const fetcher: Fetcher = async (url, init) => {
		expect(url.startsWith(root), `${url} is not under ${root}`).toBe(true);
		const address = new URL(url);
		const relative = decodeURIComponent(address.pathname.slice(new URL(root).pathname.length));
		const file = path.join(state, ...relative.split('/'));
		const onDisk = existsSync(file) ? new Uint8Array(readFileSync(file)) : null;
		const rule = rules[relative];
		const answer: Answer =
			typeof rule === 'function'
				? rule(onDisk ?? new Uint8Array())
				: (rule ?? (onDisk === null ? { status: 404 } : { status: 200, body: onDisk }));
		asked.push({
			url,
			path: relative,
			version: address.searchParams.get('v'),
			cache: init.cache,
			priority: init.priority,
			headers: headersOf(init.headers),
			answered: answer === 'throw' ? 'throw' : answer.status
		});
		if (answer === 'throw') throw new TypeError('Failed to fetch');
		return new Response(answer.body === undefined ? null : answer.body.slice().buffer, { status: answer.status });
	};
	return { fetcher, asked };
}

function headersOf(headers: HeadersInit | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	if (headers === undefined) return out;
	for (const [key, value] of new Headers(headers).entries()) out[key.toLowerCase()] = value;
	return out;
}

const decoded = (bytes: Uint8Array): Record<string, unknown> => JSON.parse(new TextDecoder().decode(bytes));
const encoded = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));

/** The index as the fixture holds it, with some fields replaced. */
const reshaped =
	(change: Record<string, unknown>): Rule =>
	(onDisk) => ({ status: 200, body: encoded({ ...decoded(onDisk), ...change }) });

interface CountedEngine {
	open: EngineOpener;
	/** How often the door reached for the engine. */
	opened: () => number;
	/** Every name the engine gave a file the door handed it, in order. */
	registered: string[];
	/** Every name the door asked the engine to drop, in order. */
	dropped: string[];
	/** Every SQL statement executed through `rows()`, in order. */
	queries: string[];
}

/**
 * The real Node engine, counting what the door asks of it. It is a wrapper, not
 * a stand-in: every file is registered in DuckDB and every statement runs there.
 * It takes each buffer the way a browser's engine does - moved, leaving the
 * caller's copy empty - because the Node engine copies instead, and a door that
 * handed one buffer over twice would pass on a copy here and read an empty file
 * in a browser.
 */
function counted(): CountedEngine {
	let opened = 0;
	let tracking: Awaited<ReturnType<EngineOpener>> | null = null;
	const registered: string[] = [];
	const dropped: string[] = [];
	const queries: string[] = [];
	const open: EngineOpener = async () => {
		opened += 1;
		if (tracking !== null) return tracking;
		const engine = await nodeEngine(locate, engineExtensionRepository());
		tracking = {
			tableNames: (sql) => engine.tableNames(sql),
			async register(bytes) {
				const moved = structuredClone(bytes, { transfer: [bytes.buffer as ArrayBuffer] });
				const name = await engine.register(moved);
				registered.push(name);
				return name;
			},
			async drop(names) {
				dropped.push(...names);
				await engine.drop(names);
			},
			rows(sql, params) {
				queries.push(sql);
				return engine.rows(sql, params);
			}
		};
		trackedEngines.add(tracking);
		return tracking;
	};
	return { open, opened: () => opened, registered, dropped, queries };
}

/** A page that has read nothing yet: a keeper over recorded responses, as
 *  `ledger.ts` makes one over `fetch`. */
function freshPage(fetcher: Fetcher, engine: CountedEngine = counted(), prefix = PREFIX): PageKeeper {
	return pageKeeper(fetchedBytes(prefix, fetcher), engine.open, configuredCatalog);
}

/** Every console warning `work` prints, and its result. */
async function warnings<T>(work: () => Promise<T>): Promise<{ result: T; warned: string[] }> {
	const warned: string[] = [];
	const original = console.warn;
	console.warn = (...parts: unknown[]) => {
		warned.push(parts.map(String).join(' '));
	};
	try {
		return { result: await work(), warned };
	} finally {
		console.warn = original;
	}
}

function fixtureEntries(period: Period, state: string = STATE): CompactEntry[] {
	const text = readFileSync(path.join(state, ...indexPath(LEDGER, period).split('/')), 'utf8');
	const reading = readIndex(JSON.parse(text), LEDGER, period);
	if (!('index' in reading)) throw new Error(`the fixture's ${period} index is refused: ${JSON.stringify(reading)}`);
	return reading.index.entries;
}

/** One of the contract's own sample indexes, under `tests/fixtures/contracts/compact-index/`,
 *  as this build's guard hands it on. */
function contractEntries(name: string, ledger: LedgerName, period: Period): CompactEntry[] {
	const text = readFileSync(path.resolve(FIXTURE, '..', 'contracts', 'compact-index', `${name}.json`), 'utf8');
	const reading = readIndex(JSON.parse(text), ledger, period);
	if (!('index' in reading)) throw new Error(`the contract sample ${name} is refused: ${JSON.stringify(reading)}`);
	return compactPeriods(reading.index);
}

test.describe('yearly expiry metadata', () => {
	test('expiry is optional and an empty yearly index keeps its mark', () => {
		const empty = compactIndex(LEDGER, 'yearly', []);
		expect(readIndex(empty, LEDGER, 'yearly')).toMatchObject({ index: { expired_through: null } });
		const expired = readIndex({ ...empty, expired_through: '2026' }, LEDGER, 'yearly');
		expect(expired).toMatchObject({ index: { entries: [], expired_through: '2026' } });
	});

	test('only a yearly index may carry a UTC year expiry mark', () => {
		for (const expired_through of ['2026-12', 2026, {}, false]) {
			const reading = readIndex({ ...compactIndex(LEDGER, 'yearly', []), expired_through }, LEDGER, 'yearly');
			expect(reading).toHaveProperty('refused.reason', 'unreadable');
		}
		for (const period of ['daily', 'monthly'] as const) {
			const reading = readIndex({ ...compactIndex(LEDGER, period, []), expired_through: '2026' }, LEDGER, period);
			expect(reading).toHaveProperty('refused.reason', 'unreadable');
		}
	});

	test('an expired entry cannot be read again, but a later entry can', () => {
		for (const covers of ['2025', '2026', '2027']) {
			const reading = readIndex({
				...compactIndex(LEDGER, 'yearly', [{ covers, rows: 1, bytes: 1, file_sha256: 'a'.repeat(64) }]),
				expired_through: '2026'
			}, LEDGER, 'yearly');
			expect('index' in reading).toBe(covers === '2027');
		}
	});
});

const columns = ['date', 'run_id', 'job', 'shard', 'cores'] as const;
const ask = (from: string, to: string, extra: Partial<SliceOptions> = {}): SliceOptions => ({
	columns,
	from,
	to,
	...extra
});
const dataAsked = (asked: Asked[]): string[] => asked.filter((one) => one.path.endsWith('.parquet')).map((one) => one.path);

/** How many times each path was asked for. */
function askedCounts(asked: Asked[]): Record<string, number> {
	const counts: Record<string, number> = {};
	for (const one of asked) counts[one.path] = (counts[one.path] ?? 0) + 1;
	return counts;
}

/** A fixture day file's path, and its bytes read from the fixture. */
const dayFile = (covers: string): string => dataPath(LEDGER, 'daily', covers);
const bytesOf = (relative: string): Uint8Array => new Uint8Array(readFileSync(path.join(STATE, ...relative.split('/'))));
const expectedAnswer = (name: string): Record<string, string | null>[] => JSON.parse(readFileSync(path.join(FIXTURE, 'answers', `${name}.json`), 'utf8'));

test('current selected metadata survives the real door without exposing article bodies', async () => {
	const source = test.info().outputPath('feed-source');
	const staticRoot = test.info().outputPath('static');
	const site = path.join(staticRoot, 'state');
	const fixture = await buildFeedLedgers(source);
	stageFeedLedgers(source, site);
	const limits = explorerConfig();
	expect(limits.max_fetch_bytes).toBe(67_108_864);
	expect(limits.reach_days).toBe(365);
	const { fetcher, asked } = recorded({}, site);
	const keeper = freshPage(fetcher);
	for (const ledger of FEED_LEDGERS) {
		const columns = await readColumns(keeper, [ledger], '2026-10-20', '2026-10-20', limits.max_fetch_bytes, 128);
		expect(columns.map((column) => column.name.slice(ledger.length + 1)), ledger).toEqual(fixture.columns[ledger]);
		expect(columns.some((column) => column.name.endsWith('.article_text'))).toBe(false);
		const result = await readAsk(keeper, {
			ledgers: [ledger], from: '2026-10-20', to: '2026-10-20', sql: `SELECT * FROM "${ledger}"`,
			maxChars: limits.query_max_chars, maxRows: limits.max_rows, maxFetchBytes: limits.max_fetch_bytes, maxFiles: 128
		});
		expect(result.state, ledger).toBe('ok');
		if (result.state !== 'ok') throw new Error(`${ledger} did not answer`);
		expect(result.columns.map((column) => column.name)).toEqual(fixture.columns[ledger]);
		expect(result.rows).toHaveLength(1);
		expect(JSON.stringify(result.rows)).not.toContain('Sanitized artifact-only body.');
	}
	const question = {
		ledgers: ['selected-articles'] as const,
		from: '2026-10-20', to: '2026-10-23',
		sql: 'SELECT title, author, categories, estimated_work AS work, ratings.base_article_score AS score, ' +
			'word_count, substance_word_count, worker_assignment AS worker FROM "selected-articles" ORDER BY date',
		maxChars: limits.query_max_chars, maxRows: limits.max_rows, maxFetchBytes: limits.max_fetch_bytes, maxFiles: 128
	};
	const answer = await readAsk(keeper, question);
	expect(answer).toMatchObject({
		state: 'ok',
		columns: [
			{ name: 'title', type: 'VARCHAR' }, { name: 'author', type: 'VARCHAR' },
			{ name: 'categories', type: 'VARCHAR[]' }, { name: 'work', type: 'BIGINT' },
			{ name: 'score', type: 'DOUBLE' }, { name: 'word_count', type: 'BIGINT' },
			{ name: 'substance_word_count', type: 'BIGINT' },
			{ name: 'worker', type: 'BIGINT' }
		],
		rows: [1].map(() => ({
			title: 'Caf\u00e9 \u6771\u4eac', author: null,
			work: '180', score: '1.5', word_count: '180', substance_word_count: '0', worker: '0'
		}))
	});
	if (answer.state !== 'ok') throw new Error('The current selected metadata must be queryable');
	expect(answer.rows[0].categories).toContain('world');
	expect(answer.rows[0].categories).toContain('science');
	expect(asked.every((one) => one.path.startsWith('compact/'))).toBe(true);
	const quiet = await readAsk(keeper, { ...question, from: '2026-10-21', to: '2026-10-22' });
	expect(quiet.state).toBe('quiet');
	const missingKeeper = freshPage(recorded({}, test.info().outputPath('absent')).fetcher);
	expect((await warnings(() => readAsk(missingKeeper, question))).result.state).toBe('missing');
	const bounded = freshPage(recorded({}, site).fetcher);
	const refused = await readAsk(bounded, { ...question, maxFetchBytes: 1, maxFiles: 128});
	expect(refused).toMatchObject({ state: 'refused', because: { kind: 'over-ceiling' } });
	unlinkSync(path.join(site, 'compact/feed-ingest-plan/selected-articles/daily/2026/10/20.parquet'));
	const gap = await warnings(() => readAsk(freshPage(recorded({}, site).fetcher), question));
	expect(gap.result).toMatchObject({ state: 'unreachable', at: '2026-10-20', fault: 'file-missing' });
});

/** The fixture's zero-row day, as the packing now records a day that held no row: an entry with no file. */
const EMPTY_DAY: CompactEntry = { covers: '2026-09-03', rows: 0, bytes: 0, state: 'empty' };
/** The fixture's hole, as the packing now records a day whose rows it could not recover. */
const LOST_DAY: CompactEntry = { covers: '2026-09-04', rows: 0, bytes: 0, state: 'lost' };

/** The fixture's daily index as the packing now writes it: the zero-row day `empty`, the
 *  hole `lost`, and `more` after the newest day. */
function withNoFile(more: CompactEntry[] = []): CompactEntry[] {
	const entries = fixtureEntries('daily').flatMap((entry) => (entry.covers === EMPTY_DAY.covers ? [EMPTY_DAY, LOST_DAY] : [entry]));
	return [...entries, ...more];
}

/** That index as the site serves it: a period with no file has no file to send. */
function servedWithNoFile(records = withNoFile()): Record<string, Rule> {
	const index = compactIndex(LEDGER, 'daily', records);
	const rules: Record<string, Rule> = { [DAILY_INDEX]: { status: 200, body: encoded(index) } };
	for (const record of index.coverage) rules[dayFile(record.covers)] = { status: 404 };
	return rules;
}

/** Rows a slice answered, counted by the day each holds. */
function rowsPerDay(result: SliceResult): Record<string, number> {
	const perDay: Record<string, number> = {};
	for (const row of result.rows) perDay[String(row.date)] = (perDay[String(row.date)] ?? 0) + 1;
	return perDay;
}

test('the engine starts while a whole file is still arriving', async () => {
	const { fetcher } = recorded();
	const engine = counted();
	let releaseArrival!: () => void;
	let markRequested!: () => void;
	const pending = new Promise<void>((resolve) => { releaseArrival = resolve; });
	const requested = new Promise<void>((resolve) => { markRequested = resolve; });
	const keeper = freshPage(async (url, init) => {
		if (new URL(url).pathname.endsWith('.parquet')) {
			markRequested();
			await pending;
		}
		return fetcher(url, init);
	}, engine);
	const reading = readSlice(keeper, LEDGER, ask('2026-09-01', '2026-09-01'));
	try {
		await requested;
		expect(engine.opened(), 'engine startup must overlap the whole-file fetch').toBe(1);
		releaseArrival();
		const result = await reading;
		expect(result.state).toBe('ok');
		expect(result.rows.map((row) => [row.date, row.job, row.shard])).toEqual([
			['2026-09-01', 'plan', 0],
			['2026-09-01', 'work', 0],
			['2026-09-01', 'work', 1]
		]);
		expect(engine.registered).toHaveLength(1);
	} finally {
		releaseArrival();
		await reading;
		await keeper.release();
	}
});

test.describe('newest day any index names', () => {
	const entry = (covers: string): CompactEntry => ({ covers, rows: 1, bytes: 1 });

	test('daily, month and year entries count through the day they cover', () => {
		expect(newestNamed([entry('2026-09-02')], [], [])).toBe('2026-09-02');
		expect(newestNamed([], [entry('2026-09')], [])).toBe('2026-09-30');
		expect(newestNamed([], [], [entry('2026')])).toBe('2026-12-31');
		expect(newestNamed([entry('2026-09-02')], [entry('2026-10')], [])).toBe('2026-10-31');
		expect(newestNamed([], [entry('2028-02')], [])).toBe('2028-02-29');
		expect(newestNamed([], [], [])).toBeNull();
	});
});

test.describe('which files a range needs', () => {
	test('each day is read through the coarsest period that holds it, one file a day', () => {
		const selection = filesFor('2026-08-30', '2026-09-01', fixtureEntries('daily'), fixtureEntries('monthly'), []);
		expect('files' in selection).toBe(true);
		if (!('files' in selection)) return;
		expect(selection.files.map((file) => [file.period, file.entry.covers, file.firstDay])).toEqual([
			['monthly', '2026-08', '2026-08-30'],
			['daily', '2026-09-01', '2026-09-01']
		]);
	});

	test('a day in a packed year is read from the year file, even where its month and day are named too', () => {
		const selection = filesFor(
			'2026-08-30',
			'2026-09-01',
			fixtureEntries('daily'),
			fixtureEntries('monthly'),
			fixtureEntries('yearly', YEAR_STATE)
		);
		expect(selection).toEqual({
			files: [{ period: 'yearly', entry: fixtureEntries('yearly', YEAR_STATE)[0], firstDay: '2026-08-30' }],
			lostDays: [],
			setAside: {}
		});
	});

	test('the first day no index names comes back instead of a file set', () => {
		expect(filesFor('2026-09-02', '2026-09-05', fixtureEntries('daily'), fixtureEntries('monthly'), [])).toEqual({
			hole: '2026-09-04'
		});
	});

	test('an empty day names no file and a lost day comes back by name, and neither is a hole', () => {
		const daily = withNoFile();
		expect(filesFor('2026-09-02', '2026-09-05', daily, fixtureEntries('monthly'), [])).toEqual({
			files: [
				{ period: 'daily', entry: daily.find((entry) => entry.covers === '2026-09-02'), firstDay: '2026-09-02' },
				{ period: 'daily', entry: daily.find((entry) => entry.covers === '2026-09-05'), firstDay: '2026-09-05' }
			],
			lostDays: ['2026-09-04'],
			setAside: {}
		});
	});

	test('a day a year lists as lost comes back by name, and the year file still answers the rest', () => {
		const [year] = fixtureEntries('yearly', YEAR_STATE);
		const lost = { ...year, lost_days: ['2026-09-04'] };
		expect(filesFor('2026-09-02', '2026-09-05', [], [], [lost])).toEqual({
			files: [{ period: 'yearly', entry: lost, firstDay: '2026-09-02' }],
			lostDays: ['2026-09-04'],
			setAside: {}
		});
		expect(filesFor('2026-09-04', '2026-09-04', [], [], [lost])).toEqual({ files: [], lostDays: ['2026-09-04'], setAside: {} });
	});

	test('each period whose packing set files aside comes back with its count, as the contract samples hold them', () => {
		// Read through the guard, which hands set_aside on: a lost day that set two
		// files aside and a packed day that set one aside are each counted.
		const days = contractEntries('a-lost-day', 'item-health', 'daily');
		expect(filesFor('2026-09-22', '2026-09-24', days, [], [])).toEqual({
			files: [
				{ period: 'daily', entry: days[0], firstDay: '2026-09-22' },
				{ period: 'daily', entry: days[2], firstDay: '2026-09-24' }
			],
			lostDays: ['2026-09-23'],
			setAside: { '2026-09-23': 2, '2026-09-24': 1 }
		});
		// A month counts its files once, under its own name, whichever of its days a span reads.
		const months = contractEntries('a-month-with-lost-days', 'item-health', 'monthly');
		expect(filesFor('2026-08-11', '2026-08-14', [], months, [])).toEqual({
			files: [{ period: 'monthly', entry: months[1], firstDay: '2026-08-11' }],
			lostDays: ['2026-08-12', '2026-08-13'],
			setAside: { '2026-08': 1 }
		});
	});

	test('only a packed record names a file, and packed is the default', () => {
		const written = { covers: '2026-09-01', rows: 1, bytes: 1 };
		expect([
			namesFile(written),
			namesFile({ ...written, state: 'packed' }),
			namesFile({ ...written, rows: 0, bytes: 0, state: 'empty' }),
			namesFile({ ...written, rows: 0, bytes: 0, state: 'lost' })
		]).toEqual([true, true, false, false]);
	});

	test('the newest file the indexes name skips a newest day that has none', () => {
		const daily = withNoFile([{ ...LOST_DAY, covers: '2026-09-06' }]);
		expect(newestFile(daily, fixtureEntries('monthly'), [])).toEqual({
			period: 'daily',
			entry: daily.find((entry) => entry.covers === '2026-09-05'),
			firstDay: '2026-09-05'
		});
		const none = [EMPTY_DAY, LOST_DAY];
		expect(newestFile(none, fixtureEntries('monthly'), [])).toEqual({
			period: 'monthly',
			entry: fixtureEntries('monthly')[0],
			firstDay: '2026-08-01'
		});
		expect(newestFile(none, [], [])).toBeNull();
	});

	test('a year file sits in a folder named for its year', () => {
		expect(dataPath(LEDGER, 'yearly', '2026')).toBe('compact/host-fingerprint/yearly/2026/2026.parquet');
	});

	test('a range crosses a month end one UTC day at a time', () => {
		expect(daysBetween('2026-08-30', '2026-09-02')).toEqual(['2026-08-30', '2026-08-31', '2026-09-01', '2026-09-02']);
	});
});

test.describe('the four states, before the engine is needed', () => {
	test('a ledger with no daily index is missing, not packed, and nothing else is asked', async () => {
		const { fetcher, asked } = recorded({ [DAILY_INDEX]: { status: 404 } });
		const engine = counted();
		const { result } = await warnings(() => readSlice(freshPage(fetcher, engine), LEDGER, ask('2026-09-01', '2026-09-02')));
		expect(result).toEqual({ state: 'missing', rows: [], fault: 'not-packed' });
		expect(asked.map((one) => one.path)).toEqual([DAILY_INDEX]);
		expect(engine.opened()).toBe(0);
	});

	test('a span of zero-row days is quiet, fetches no data file and starts no engine', async () => {
		const { fetcher, asked } = recorded();
		const engine = counted();
		expect(await readSlice(freshPage(fetcher, engine), LEDGER, ask('2026-09-03', '2026-09-03'))).toEqual({
			state: 'quiet',
			rows: [],
			first: '2026-09-03',
			through: '2026-09-05',
			lostDays: [],
			setAside: {}
		});
		expect(asked.map((one) => one.path)).toEqual([DAILY_INDEX]);
		expect(engine.opened()).toBe(0);
	});

	test('a span wholly after the newest compacted day is quiet, and says how far the data reaches', async () => {
		const { fetcher, asked } = recorded();
		expect(await readSlice(freshPage(fetcher), LEDGER, ask('2026-09-06', '2026-09-10'))).toEqual({
			state: 'quiet',
			rows: [],
			first: '2026-09-06',
			through: '2026-09-05',
			lostDays: [],
			setAside: {}
		});
		expect(asked.map((one) => one.path)).toEqual([DAILY_INDEX]);
	});

	test('a day past the newest compacted day is clamped away rather than asked for', async () => {
		const { fetcher, asked } = recorded();
		await readSlice(freshPage(fetcher), LEDGER, ask('2026-09-05', '2026-09-10'));
		expect(dataAsked(asked)).toEqual(['compact/host-fingerprint/daily/2026/09/05.parquet']);
	});

	test('a hole is unreachable at that day, named day-missing, and no data file is fetched', async () => {
		const { fetcher, asked } = recorded();
		const engine = counted();
		const { result, warned } = await warnings(() =>
			readSlice(freshPage(fetcher, engine), LEDGER, ask('2026-09-02', '2026-09-05'))
		);
		expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-09-04', fault: 'day-missing' });
		expect(dataAsked(asked)).toEqual([]);
		expect(engine.opened()).toBe(0);
		expect(warned.join('\n')).toContain('no index names 2026-09-04');
	});

	test('monthly.json is asked for only when the span starts before the oldest daily day', async () => {
		const later = recorded();
		await readSlice(freshPage(later.fetcher), LEDGER, ask('2026-08-31', '2026-09-01'));
		expect(later.asked.map((one) => one.path)).not.toContain(MONTHLY_INDEX);
		const earlier = recorded();
		await readSlice(freshPage(earlier.fetcher), LEDGER, ask('2026-08-30', '2026-09-01'));
		expect(earlier.asked.map((one) => one.path)).toContain(MONTHLY_INDEX);
	});

	test('yearly.json is asked for only when the span starts before the oldest day the other two name', async () => {
		const inside = recorded();
		await readSlice(freshPage(inside.fetcher), LEDGER, ask('2026-08-01', '2026-09-01'));
		expect(inside.asked.map((one) => one.path)).not.toContain(YEARLY_INDEX);
		const before = recorded();
		await readSlice(freshPage(before.fetcher), LEDGER, ask('2026-07-31', '2026-09-01'));
		expect(before.asked.map((one) => one.path)).toContain(YEARLY_INDEX);
	});

	test('a yearly index stamped newer than this build is refused, and no data is fetched', async () => {
		const { fetcher, asked } = recorded({ [YEARLY_INDEX]: reshaped({ version: '2099-01-01' }) }, YEAR_STATE);
		const { result, warned } = await warnings(() => readSlice(freshPage(fetcher), LEDGER, ask('2026-08-30', '2026-09-02')));
		expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-08-30', fault: null });
		expect(dataAsked(asked)).toEqual([]);
		expect(warned.join('\n')).toContain('yearly.json is stamped 2099-01-01');
	});

	test('a day both indexes name is fetched once, from the month', async () => {
		const { fetcher, asked } = recorded();
		await readSlice(freshPage(fetcher), LEDGER, ask('2026-08-30', '2026-09-01'));
		expect(dataAsked(asked)).toEqual([
			'compact/host-fingerprint/monthly/2026/08.parquet',
			'compact/host-fingerprint/daily/2026/09/01.parquet'
		]);
	});

	test('with no monthly.json, a span that starts before the oldest daily day is index-missing', async () => {
		const { fetcher } = recorded({ [MONTHLY_INDEX]: { status: 404 } });
		const { result } = await warnings(() =>
			readSlice(freshPage(fetcher), LEDGER, ask('2026-08-30', '2026-09-01'))
		);
		expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-08-30', fault: 'index-missing' });
	});

	test('with no monthly.json, a span inside the daily days draws, and monthly.json is never asked for', async () => {
		const { fetcher, asked } = recorded({ [MONTHLY_INDEX]: { status: 404 } });
		const { result, warned } = await warnings(() =>
			readSlice(freshPage(fetcher), LEDGER, ask('2026-08-31', '2026-09-01'))
		);
		expect(result, warned.join('\n')).toMatchObject({ state: 'ok', through: '2026-09-05' });
		expect(asked.map((one) => one.path)).not.toContain(MONTHLY_INDEX);
		expect(warned).toEqual([]);
	});

	test('an index stamped newer than this build is refused: both stamps on the console, no data fetched', async () => {
		const { fetcher, asked } = recorded({ [DAILY_INDEX]: reshaped({ version: '2099-01-01' }) });
		const { result, warned } = await warnings(() =>
			readSlice(freshPage(fetcher), LEDGER, ask('2026-08-30', '2026-09-02'))
		);
		expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-08-30', fault: null });
		expect(asked.map((one) => one.path)).toEqual([DAILY_INDEX]);
		expect(warned.join('\n')).toContain('2099-01-01');
		expect(warned.join('\n')).toContain(COMPACT_INDEX_STAMP);
	});

	test('an old index is refused without opening files', async () => {
		const { fetcher, asked } = recorded({ [DAILY_INDEX]: reshaped({ version: '2026-10-25' }) });
		const { result, warned } = await warnings(() =>
			readSlice(freshPage(fetcher), LEDGER, ask('2026-09-03', '2026-09-03'))
		);
		expect(result).toMatchObject({ state: 'unreachable', at: '2026-09-03' });
		expect(warned.join('\n')).toContain('unsupported version');
		expect(dataAsked(asked)).toEqual([]);
	});

	test('a monthly index stamped newer than this build is refused too', async () => {
		const { fetcher } = recorded({ [MONTHLY_INDEX]: reshaped({ version: '2099-01-01' }) });
		const { result } = await warnings(() =>
			readSlice(freshPage(fetcher), LEDGER, ask('2026-08-30', '2026-09-01'))
		);
		expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-08-30', fault: null });
	});

	const unreadable: [string, Rule][] = [
		['not JSON', { status: 200, body: new TextEncoder().encode('{"entries": [') }],
		['another ledger', reshaped({ ledger: 'summary-quality-evals' })],
		['entries out of order', reshaped({ entries: [{ covers: '2026-09-02', rows: 1, bytes: 1 }, { covers: '2026-09-01', rows: 1, bytes: 1 }] })],
		['a month in a daily index', reshaped({ entries: [{ covers: '2026-09', rows: 1, bytes: 1 }] })],
		['a year in a daily index', reshaped({ entries: [{ covers: '2026', rows: 1, bytes: 1 }] })],
		['a refused fetch', 'throw'],
		['a server error', { status: 500 }]
	];
	for (const [what, rule] of unreadable) {
		test(`a daily index that is ${what} is unreachable from the first day asked`, async () => {
			const { fetcher, asked } = recorded({ [DAILY_INDEX]: rule });
			const { result, warned } = await warnings(() =>
				readSlice(freshPage(fetcher), LEDGER, ask('2026-09-01', '2026-09-02'))
			);
			expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-09-01', fault: null });
			expect(dataAsked(asked)).toEqual([]);
			expect(warned.join('\n')).toContain('daily.json');
		});
	}

	test('a named file that is not there is unreachable at the first day it covers in the span, named file-missing', async () => {
		const { fetcher } = recorded({ 'compact/host-fingerprint/daily/2026/09/02.parquet': { status: 404 } });
		const engine = counted();
		const { result } = await warnings(() =>
			readSlice(freshPage(fetcher, engine), LEDGER, ask('2026-09-01', '2026-09-02'))
		);
		expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-09-02', fault: 'file-missing' });
		expect(engine.opened()).toBe(1);
		expect(engine.registered).toEqual([]);
	});

	test('a file whose decoded length is not its entry bytes is unreachable, and the engine never sees it', async () => {
		const { fetcher } = recorded({
			'compact/host-fingerprint/monthly/2026/08.parquet': (onDisk) => ({ status: 200, body: onDisk.slice(0, -1) })
		});
		const engine = counted();
		const { result, warned } = await warnings(() =>
			readSlice(freshPage(fetcher, engine), LEDGER, ask('2026-08-30', '2026-09-01'))
		);
		expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-08-30', fault: null });
		expect(engine.opened()).toBe(1);
		expect(engine.registered).toEqual([]);
		// The fixture's month file for 2026-08 is 13,639 bytes, and it arrived one byte short.
		expect(warned.join('\n')).toContain('arrived as 13638 bytes and its entry says 13639');
	});

	test('a staged index revalidates, and a data file is asked for by its entry version at low priority', async () => {
		const { fetcher, asked } = recorded();
		await readSlice(freshPage(fetcher), LEDGER, ask('2026-08-30', '2026-09-01'));
		// The fixture's month entry for 2026-08 holds 3 rows in 13,639 bytes, and its day entry
		// for 2026-09-01 holds 3 rows in 13,631.
		const versions: Record<string, string> = {
			[dataPath(LEDGER, 'monthly', '2026-08')]: '3-13639',
			[dayFile('2026-09-01')]: '3-13631'
		};
		expect(dataAsked(asked)).toEqual(Object.keys(versions));
		for (const one of asked) {
			if (one.path.endsWith('.json')) {
				expect(one, one.path).toMatchObject({ cache: 'no-cache', version: null });
				expect(one.priority, one.path).toBeUndefined();
			} else {
				expect(one.version, one.path).toBe(versions[one.path]);
				expect(one.cache, one.path).toBeUndefined();
				expect(one.priority, one.path).toBe('low');
			}
		}
	});

	test('an engine that does not start is unreachable from the first day asked, and the console says why', async () => {
		const { fetcher } = recorded();
		const { result, warned } = await warnings(() =>
			readSlice(
				pageKeeper(fetchedBytes(PREFIX, fetcher), () =>
					Promise.reject(new Error('this browser has no WebAssembly exception handling')),
					configuredCatalog
				),
				LEDGER,
				ask('2026-09-01', '2026-09-02')
			)
		);
		expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-09-01', fault: null });
		expect(warned.join('\n')).toContain('no WebAssembly exception handling');
	});
});

test.describe('a request the door refuses before it fetches anything', () => {
	const refused: [string, SliceOptions][] = [
		['no columns', { columns: [], from: '2026-09-01', to: '2026-09-02' }],
		['a column that is not a name', { columns: ['date"; drop table x; --'], from: '2026-09-01', to: '2026-09-02' }],
		['a filter on a column that is not a name', { ...ask('2026-09-01', '2026-09-02'), where: [{ column: 'Shard', op: '=', value: 1 }] }],
		['"from" after "to"', ask('2026-09-02', '2026-09-01')],
		['a day that is not a day', ask('2026-9-1', '2026-09-02')],
		['a day that does not exist', ask('2026-02-30', '2026-03-01')],
		['a day past the 31st', ask('2026-08-32', '2026-09-01')],
		['an empty "in" list', { ...ask('2026-09-01', '2026-09-02'), where: [{ column: 'job', op: 'in', value: [] }] }]
	];
	for (const [what, options] of refused) {
		test(`it refuses ${what} by name`, async () => {
			const { fetcher, asked } = recorded();
			await expect(readSlice(freshPage(fetcher), LEDGER, options)).rejects.toThrow(SliceRequestError);
			expect(asked).toEqual([]);
		});
	}

	test('it refuses a ledger outside the closed set', async () => {
		const { fetcher, asked } = recorded();
		await expect(
			readSlice(freshPage(fetcher), 'state/../../secrets' as typeof LEDGER, ask('2026-09-01', '2026-09-02'))
		).rejects.toThrow(SliceRequestError);
		expect(asked).toEqual([]);
	});
});

test.describe('the statement, and the values it hands back', () => {
	test('every caller value is bound, every name is quoted, and an absent column reads as null', () => {
		const request = checkedRequest({
			columns: ['date', 'shard', 'absent'],
			from: '2026-09-01',
			to: '2026-09-02',
			where: [
				{ column: 'job', op: 'in', value: ["work'); drop table x; --", 'plan'] },
				{ column: 'shard', op: '>=', value: 1 }
			]
		});
		const { sql, params } = statementFor("['door/1.parquet']", new Set(['date', 'shard', 'job']), request, '2026-09-02');
		expect(sql).toBe(
			`SELECT "date", "shard", NULL AS "absent" FROM read_parquet(['door/1.parquet'], union_by_name = true) ` +
				`WHERE "date" >= ? AND "date" <= ? AND "job" IN (?, ?) AND "shard" >= ?`
		);
		expect(params).toEqual(['2026-09-01', '2026-09-02', "work'); drop table x; --", 'plan', 1]);
		expect(sql).not.toContain('drop table');
	});

	test('a ledger whose rows carry no date is placed in the span by the day each row was filed under', () => {
		// The hand marks have no `date` cell. Placed by a null day, every row would
		// fall outside every span and the panel would read no mark at all.
		const request = checkedRequest({ columns: ['covers', 'left_url'], from: '2026-09-01', to: '2026-09-02' });
		const dateless = statementFor("['door/1.parquet']", new Set(['covers', 'left_url']), request, '2026-09-02');
		expect(dateless.sql).toBe(
			`SELECT "covers", "left_url" FROM read_parquet(['door/1.parquet'], union_by_name = true) ` +
				`WHERE "covers" >= ? AND "covers" <= ?`
		);
		// Where a file holds both, `date` places the row, as it always has.
		const dated = statementFor("['door/1.parquet']", new Set(['date', 'covers', 'left_url']), request, '2026-09-02');
		expect(dated.sql).toContain(`WHERE "date" >= ? AND "date" <= ?`);
	});

	test('a 64-bit integer comes back as a number, and one a number cannot hold exactly is refused by name', () => {
		expect(cellOf('shard', 3n)).toBe(3);
		expect(cellOf('rows', BigInt(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
		expect(() => cellOf('rows', BigInt(Number.MAX_SAFE_INTEGER) + 1n)).toThrow(SliceValueError);
		expect(() => cellOf('flags', ['avx2'])).toThrow(/holds a value of type object/);
		expect(cellOf('vm_zone', null)).toBeNull();
		expect(cellOf('mhz_max', 3529.5)).toBe(3529.5);
	});
});

test.describe('THE ORACLE through the engine, at both entry points', () => {
	/** The same request through the browser's byte source and through the disk. */
	async function bothWays(options: SliceOptions): Promise<{ browser: SliceResult; disk: SliceResult; warned: string[] }> {
		const { fetcher } = recorded();
		const { result: browser, warned } = await warnings(() =>
			readSlice(freshPage(fetcher), LEDGER, options)
		);
		const { result: disk, warned: more } = await warnings(() => sliceFromDisk(STATE, LEDGER, options));
		return { browser, disk, warned: [...warned, ...more] };
	}

	test('exactly the requested columns for exactly the requested days, the same rows both ways', async () => {
		const { browser, disk, warned } = await bothWays(ask('2026-09-01', '2026-09-02'));
		expect(disk, warned.join('\n')).toMatchObject({ state: 'ok', through: '2026-09-05' });
		expect(browser).toEqual(disk);
		if (disk.state !== 'ok') return;
		for (const row of disk.rows) expect(Object.keys(row)).toEqual([...columns]);
		const perDay: Record<string, number> = {};
		for (const row of disk.rows) perDay[String(row.date)] = (perDay[String(row.date)] ?? 0) + 1;
		expect(perDay).toEqual({ '2026-09-01': 3, '2026-09-02': 2 });
		expect(disk.rows.every((row) => typeof row.shard === 'number' && typeof row.cores === 'number')).toBe(true);
	});

	test('a day both indexes name is read from the month file alone', async () => {
		const { disk, warned } = await bothWays(ask('2026-08-30', '2026-09-01', { columns: ['date', 'run_id', 'shard'] }));
		expect(disk, warned.join('\n')).toMatchObject({ state: 'ok' });
		if (disk.state !== 'ok') return;
		expect(disk.rows.filter((row) => row.date === '2026-08-31')).toEqual([
			{ date: '2026-08-31', run_id: '2026-08-31-17810000001', shard: 0 }
		]);
		expect(disk.rows).toHaveLength(6);
	});

	test('a span reads the same rows from its year file as from its month and day files, both ways', async () => {
		const span = ask('2026-08-30', '2026-09-02');
		const { disk: unpacked, warned } = await bothWays(span);
		expect(unpacked, warned.join('\n')).toMatchObject({ state: 'ok', through: '2026-09-05' });
		const { fetcher, asked } = recorded({}, YEAR_STATE);
		const { result: browser, warned: more } = await warnings(() => readSlice(freshPage(fetcher), LEDGER, span));
		const { result: disk } = await warnings(() => sliceFromDisk(YEAR_STATE, LEDGER, span));
		expect(disk, more.join('\n')).toMatchObject({ state: 'ok', through: '2027-01-01' });
		expect(browser).toEqual(disk);
		if (disk.state !== 'ok' || unpacked.state !== 'ok') return;
		expect(disk.rows).toEqual(unpacked.rows);
		expect(disk.rows).toHaveLength(8);
		expect(dataAsked(asked)).toEqual([dataPath(LEDGER, 'yearly', '2026')]);
	});

	test('a filter narrows the rows, and a filter that matches nothing is quiet rather than an empty ok', async () => {
		// Up to 09-03, the zero-row day: 09-04 is the fixture's hole, and a hole is unreachable.
		const narrowed = await bothWays(ask('2026-09-01', '2026-09-03', { where: [{ column: 'job', op: '=', value: 'plan' }] }));
		expect(narrowed.disk, narrowed.warned.join('\n')).toMatchObject({ state: 'ok' });
		if (narrowed.disk.state === 'ok') expect(narrowed.disk.rows.map((row) => row.job)).toEqual(['plan']);
		expect(narrowed.browser).toEqual(narrowed.disk);
		const nothing = await bothWays(ask('2026-09-01', '2026-09-03', { where: [{ column: 'shard', op: '>', value: 9 }] }));
		expect(nothing.disk, nothing.warned.join('\n')).toEqual({ state: 'quiet', rows: [], first: '2026-09-01', through: '2026-09-05', lostDays: [], setAside: {} });
		expect(nothing.browser).toEqual(nothing.disk);
	});
});

test.describe('what a page keeps', () => {
	test('reports which wanted files were fetched and which were already held', async () => {
		const { fetcher } = recorded();
		const engine = counted();
		const page = freshPage(fetcher, engine);
		const entry = fixtureEntries('daily').find((one) => one.covers === '2026-09-01');
		expect(entry).toBeDefined();
		const file = {
			path: dayFile('2026-09-01'),
			version: `${entry?.rows}-${entry?.bytes}`,
			bytes: bytesOf(dayFile('2026-09-01')).byteLength,
			byRange: false
		};
		const first = await page.hold([file]);
		expect(first).toMatchObject({ fetched: [true] });
		if (!('failed' in first)) await first.done();
		const second = await page.hold([file]);
		expect(second).toMatchObject({ fetched: [false] });
		if (!('failed' in second)) await second.done();
	});

	test('the Data explorer startAfresh path makes the next askCost and ask read every index again', async () => {
		const { fetcher, asked } = recorded();
		const first = freshPage(fetcher);
		const ledgers = ['host-fingerprint', 'item-health'] as const;
		await readAskCost(first, ledgers, '2026-09-01', '2026-09-01');
		await readAsk(first, {
			ledgers,
			from: '2026-09-01',
			to: '2026-09-01',
			sql: 'SELECT count(*) AS rows FROM "host-fingerprint"',
			maxChars: 100,
			maxRows: 10,
			maxFetchBytes: 100_000_000, maxFiles: 128
		});
		const firstIndexes = asked.filter((one) => one.path.endsWith('.json')).map((one) => one.path).sort();
		expect(firstIndexes).toEqual([
			indexPath('host-fingerprint', 'daily'),
			indexPath('host-fingerprint', 'monthly'),
			indexPath('host-fingerprint', 'yearly'),
			indexPath('item-health', 'daily'),
			indexPath('item-health', 'monthly'),
			indexPath('item-health', 'yearly')
		].sort());

		await first.release();
		const second = freshPage(fetcher);
		await readAskCost(second, ledgers, '2026-09-01', '2026-09-01');
		await readAsk(second, {
			ledgers,
			from: '2026-09-01',
			to: '2026-09-01',
			sql: 'SELECT count(*) AS rows FROM "item-health"',
			maxChars: 100,
			maxRows: 10,
			maxFetchBytes: 100_000_000, maxFiles: 128
		});
		const counts = askedCounts(asked.filter((one) => one.path.endsWith('.json')));
		for (const path of firstIndexes) expect(counts[path], `${path} was not read again after startAfresh`).toBe(2);
	});

	const MONTH_FILE = dataPath(LEDGER, 'monthly', '2026-08');
	/** Both indexes and every file a span from 2026-08-30 to 2026-09-02 reads, each once. */
	const ONCE_EACH = {
		[DAILY_INDEX]: 1,
		[MONTHLY_INDEX]: 1,
		[MONTH_FILE]: 1,
		[dayFile('2026-09-01')]: 1,
		[dayFile('2026-09-02')]: 1
	};

	/** The index as the fixture holds it after a deploy: each entry passed through
	 *  `change`, and an entry it answers `null` for gone. */
	const redeployed = (onDisk: Uint8Array, change: (entry: CompactEntry) => CompactEntry | null): Uint8Array => {
		const index = decoded(onDisk) as { entries: CompactEntry[] };
		const entries = index.entries.map(change).filter((entry): entry is CompactEntry => entry !== null);
		return encoded({ ...index, entries });
	};

	test('two slices over overlapping spans fetch and register each file once, and the second answers what a fresh page would', async () => {
		const { fetcher, asked } = recorded();
		const engine = counted();
		const page = freshPage(fetcher, engine);
		expect(await readSlice(page, LEDGER, ask('2026-08-30', '2026-09-01'))).toMatchObject({ state: 'ok' });
		const second = await readSlice(page, LEDGER, ask('2026-09-01', '2026-09-02'));
		expect(askedCounts(asked)).toEqual(ONCE_EACH);
		expect(engine.registered).toHaveLength(3);
		expect(new Set(engine.registered).size).toBe(3);
		// The engine took every buffer the way a browser's does, so a second slice
		// that handed one over again would have read an empty file.
		const fresh = await readSlice(freshPage(recorded().fetcher), LEDGER, ask('2026-09-01', '2026-09-02'));
		expect(fresh).toMatchObject({ state: 'ok' });
		expect(second).toEqual(fresh);
	});

	test('two slices asked at the same moment share every fetch and every registration', async () => {
		const { fetcher, asked } = recorded();
		const engine = counted();
		const page = freshPage(fetcher, engine);
		const [one, two] = await Promise.all([
			readSlice(page, LEDGER, ask('2026-08-30', '2026-09-02')),
			readSlice(page, LEDGER, ask('2026-08-30', '2026-09-02'))
		]);
		expect(one).toMatchObject({ state: 'ok' });
		expect(two).toEqual(one);
		expect(askedCounts(asked)).toEqual(ONCE_EACH);
		expect(engine.registered).toHaveLength(3);
	});

	test('cached Parquet column sets avoid repeated schema queries across overlapping slices until release', async () => {
		const { fetcher } = recorded();
		const engine = counted();
		const page = freshPage(fetcher, engine);
		const schemaQueries = () => engine.queries.filter((sql) => sql.includes('parquet_schema') || sql.startsWith('DESCRIBE'));
		expect(await readSlice(page, LEDGER, ask('2026-08-30', '2026-09-01'))).toMatchObject({ state: 'ok' });
		expect(schemaQueries()).toHaveLength(1);
		// A repeat slice over the same files runs zero schema queries.
		expect(await readSlice(page, LEDGER, ask('2026-08-30', '2026-09-01', { columns: ['date', 'cores'] }))).toMatchObject({ state: 'ok' });
		expect(schemaQueries()).toHaveLength(1);
		// A concurrent burst over overlapping files queries only the unseen 2026-09-02 file once.
		await Promise.all([
			readSlice(page, LEDGER, ask('2026-09-01', '2026-09-02')),
			readSlice(page, LEDGER, ask('2026-09-01', '2026-09-02', { columns: ['date', 'job'] }))
		]);
		expect(schemaQueries()).toHaveLength(2);
		expect(schemaQueries()[1]).not.toContain(engine.registered[1]!);
		// After release, column sets are cleared so a re-opened file is described again.
		await page.release();
		expect(await readSlice(page, LEDGER, ask('2026-09-01', '2026-09-01'))).toMatchObject({ state: 'ok' });
		expect(schemaQueries()).toHaveLength(3);
	});

	test('a fetch that threw is not kept, so the next slice asks again', async () => {
		let indexAsks = 0;
		let fileAsks = 0;
		const { fetcher, asked } = recorded({
			[DAILY_INDEX]: (onDisk) => (++indexAsks === 1 ? 'throw' : { status: 200, body: onDisk }),
			[dayFile('2026-09-01')]: (onDisk) => (++fileAsks === 1 ? 'throw' : { status: 200, body: onDisk })
		});
		const engine = counted();
		const page = freshPage(fetcher, engine);
		const turns: { result: SliceResult; warned: string[] }[] = [];
		for (let turn = 0; turn < 3; turn += 1) {
			turns.push(await warnings(() => readSlice(page, LEDGER, ask('2026-09-01', '2026-09-02'))));
		}
		expect(turns.map(({ result }) => result.state)).toEqual(['unreachable', 'unreachable', 'ok']);
		expect(turns[0].warned.join('\n')).toContain('daily.json cannot be read: it could not be fetched');
		expect(turns[1].warned.join('\n')).toContain(`${dayFile('2026-09-01')} could not be fetched`);
		// The second slice fetched 2026-09-02 whole but could not be answered, so it
		// registered nothing, and a page keeps no bytes: the third fetches it again.
		expect(askedCounts(asked)).toEqual({ [DAILY_INDEX]: 2, [dayFile('2026-09-01')]: 2, [dayFile('2026-09-02')]: 2 });
		expect(engine.registered).toHaveLength(2);
	});

	test('a file that is not there is kept as absent, asked for once, and told to the console once', async () => {
		const { fetcher, asked } = recorded({ [dayFile('2026-09-02')]: { status: 404 } });
		const page = freshPage(fetcher);
		const told: string[] = [];
		for (let turn = 0; turn < 2; turn += 1) {
			const { result, warned } = await warnings(() => readSlice(page, LEDGER, ask('2026-09-02', '2026-09-02')));
			expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-09-02', fault: 'file-missing' });
			told.push(...warned);
		}
		expect(askedCounts(asked)).toEqual({ [DAILY_INDEX]: 1, [dayFile('2026-09-02')]: 1 });
		expect(told).toEqual([
			`[ledger] file-missing host-fingerprint state/${dayFile('2026-09-02')}: daily.json names it; it is not there. ` +
				'Reload; if it stays, re-pack that day.'
		]);
	});

	test('a file of the wrong length is neither registered nor kept, so the next slice fetches it again', async () => {
		let asks = 0;
		const { fetcher, asked } = recorded({
			[dayFile('2026-09-02')]: (onDisk) => ({ status: 200, body: ++asks === 1 ? onDisk.slice(0, -1) : onDisk })
		});
		const engine = counted();
		const page = freshPage(fetcher, engine);
		const { result } = await warnings(() => readSlice(page, LEDGER, ask('2026-09-02', '2026-09-02')));
		expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-09-02', fault: null });
		expect(engine.registered).toEqual([]);
		expect(await readSlice(page, LEDGER, ask('2026-09-02', '2026-09-02'))).toMatchObject({ state: 'ok' });
		expect(askedCounts(asked)[dayFile('2026-09-02')]).toBe(2);
		expect(engine.registered).toHaveLength(1);
	});

	test('a file whose entry names a new version is fetched and registered again by the next page, and the open page keeps what it holds', async () => {
		// A page keeps its index, so an entry can change only for the next page: a
		// reload in a browser, the next call at build time. The deploy re-packs
		// 2026-09-02 - the site serves other bytes for it, and daily.json names their
		// length. The stand-in bytes are 2026-09-05's file, so the re-packed day holds
		// no row dated 2026-09-02, which is how the two answers tell the files apart.
		const repacked = bytesOf(dayFile('2026-09-05'));
		let deployed = false;
		const { fetcher, asked } = recorded({
			[DAILY_INDEX]: (onDisk) => ({
				status: 200,
				body: deployed
					? redeployed(onDisk, (entry) => (entry.covers === '2026-09-02' ? { ...entry, bytes: repacked.byteLength } : entry))
					: onDisk
			}),
			[dayFile('2026-09-02')]: (onDisk) => ({ status: 200, body: deployed ? repacked : onDisk })
		});
		const engine = counted();
		const open = freshPage(fetcher, engine);
		const before = await readSlice(open, LEDGER, ask('2026-09-02', '2026-09-02'));
		expect(before).toMatchObject({ state: 'ok' });
		deployed = true;
		expect(await readSlice(open, LEDGER, ask('2026-09-02', '2026-09-02'))).toEqual(before);
		expect(await readSlice(freshPage(fetcher, engine), LEDGER, ask('2026-09-02', '2026-09-02'))).toEqual({
			state: 'quiet',
			rows: [],
			first: '2026-09-02',
			through: '2026-09-05',
			lostDays: [],
			setAside: {}
		});
		// 2026-09-02 holds 2 rows in 13,578 bytes, and its re-packed stand-in is 2026-09-05's
		// file of 13,253 bytes, under the same row count.
		expect(asked.filter((one) => one.path === dayFile('2026-09-02')).map((one) => one.version)).toEqual([
			'2-13578',
			'2-13253'
		]);
		expect(engine.registered).toHaveLength(2);
		expect(new Set(engine.registered).size).toBe(2);
	});

	test('an open page answers unreachable for a day file removed or re-packed after it opened, and the next page reads the day', async () => {
		// The deploy takes 2026-08-31 into its month, so daily.json stops naming it and
		// its day file goes; and it re-packs 2026-09-05, which the open page has not
		// read yet, with other bytes.
		const repacked = bytesOf(dayFile('2026-09-02'));
		let deployed = false;
		const { fetcher } = recorded({
			[DAILY_INDEX]: (onDisk) => ({
				status: 200,
				body: deployed
					? redeployed(onDisk, (entry) => {
							if (entry.covers === '2026-08-31') return null;
							return entry.covers === '2026-09-05' ? { ...entry, bytes: repacked.byteLength } : entry;
						})
					: onDisk
			}),
			[dayFile('2026-08-31')]: (onDisk) => (deployed ? { status: 404 } : { status: 200, body: onDisk }),
			[dayFile('2026-09-05')]: (onDisk) => ({ status: 200, body: deployed ? repacked : onDisk })
		});
		const open = freshPage(fetcher);
		// The page reads daily.json before the deploy.
		expect(await readSlice(open, LEDGER, ask('2026-09-03', '2026-09-03'))).toMatchObject({ state: 'quiet' });
		deployed = true;
		const removed = await warnings(() => readSlice(open, LEDGER, ask('2026-08-31', '2026-08-31')));
		expect(removed.result).toEqual({ state: 'unreachable', rows: [], at: '2026-08-31', fault: 'file-missing' });
		expect(removed.warned.join('\n')).toContain(
			`[ledger] file-missing host-fingerprint state/${dayFile('2026-08-31')}: daily.json names it; it is not there.`
		);
		const changed = await warnings(() => readSlice(open, LEDGER, ask('2026-09-05', '2026-09-05')));
		expect(changed.result).toEqual({ state: 'unreachable', rows: [], at: '2026-09-05', fault: null });
		// The open page still holds 2026-09-05's entry of 13,253 bytes, and the re-packed file
		// it is sent is 2026-09-02's 13,578.
		expect(changed.warned.join('\n')).toContain('arrived as 13578 bytes and its entry says 13253');
		const reloaded = freshPage(fetcher);
		expect(await readSlice(reloaded, LEDGER, ask('2026-08-31', '2026-08-31', { columns: ['date', 'run_id', 'shard'] }))).toEqual({
			state: 'ok',
			rows: [{ date: '2026-08-31', run_id: '2026-08-31-17810000001', shard: 0 }],
			first: '2026-08-31',
			through: '2026-09-05',
			lostDays: [],
			setAside: {}
		});
	});

	test('every file the engine holds is named door/<n>.parquet, and the engine mints the name', async () => {
		const engine = counted();
		await readSlice(freshPage(recorded().fetcher, engine), LEDGER, ask('2026-08-30', '2026-09-02'));
		expect(engine.registered).toHaveLength(3);
		for (const name of engine.registered) expect(name).toMatch(/^door\/\d+\.parquet$/);
	});

	test('only a year file is offered to the engine by byte range, and an engine that reads no host is handed it whole', async () => {
		// The Node engine has no reader for a host, so the byte source hands it the year file whole.
		const offered: WantedFile[] = [];
		const watched = (page: PageKeeper): PageKeeper => ({
			...page,
			hold: (files) => {
				offered.push(...files);
				return page.hold(files);
			}
		});
		const unpacked = recorded();
		const span = ask('2026-08-30', '2026-09-02');
		expect(await readSlice(watched(freshPage(unpacked.fetcher)), LEDGER, span)).toMatchObject({ state: 'ok' });
		const packed = recorded({}, YEAR_STATE);
		const engine = counted();
		expect(await readSlice(watched(freshPage(packed.fetcher, engine)), LEDGER, span)).toMatchObject({ state: 'ok' });
		const yearFile = dataPath(LEDGER, 'yearly', '2026');
		expect(offered.map((file) => [file.path, file.byRange])).toEqual([
			[MONTH_FILE, false],
			[dayFile('2026-09-01'), false],
			[dayFile('2026-09-02'), false],
			[yearFile, true]
		]);
		// The year file holds 10 rows in 20,449 bytes.
		expect(packed.asked.filter((one) => one.path === yearFile).map((one) => one.version)).toEqual(['10-20449']);
		expect(engine.registered).toHaveLength(1);
	});

	test('each read of a file by range gets an address no earlier read used, under the version its entry names', () => {
		// The browser keeps the parts it fetched by address, and every deploy gives every
		// file a new ETag, so a read at an earlier read's address can be sent the whole file.
		const file = dataPath(LEDGER, 'yearly', '2026');
		const page = fetchedBytes(PREFIX, recorded().fetcher);
		const reloaded = fetchedBytes(PREFIX, recorded().fetcher);
		const addresses = [page.address?.(file, '10-20449'), page.address?.(file, '10-20449'), reloaded.address?.(file, '10-20449')];
		expect(new Set(addresses).size, addresses.join('\n')).toBe(addresses.length);
		for (const address of addresses) {
			const url = new URL(address ?? '');
			expect(`${url.origin}${url.pathname}`).toBe(`${PREFIX}/state/${file}`);
			expect(url.searchParams.get('v')).toBe('10-20449');
		}
	});

	test('a page keeps its files registered, and a build-time call drops every file it registered when it ends', async () => {
		const real = await nodeEngine(locate, engineExtensionRepository());
		const held = async (): Promise<string[]> =>
			(await real.rows(`SELECT file FROM glob('door/*') ORDER BY file`, [])).map((row) => String(row.file));
		const engine = counted();
		await readSlice(freshPage(recorded().fetcher, engine), LEDGER, ask('2026-08-30', '2026-09-02'));
		expect(await held()).toEqual(expect.arrayContaining(engine.registered));
		expect(engine.dropped).toEqual([]);
		const before = await held();
		const { result, warned } = await warnings(() => sliceFromDisk(STATE, LEDGER, ask('2026-08-30', '2026-09-02')));
		expect(result, warned.join('\n')).toMatchObject({ state: 'ok' });
		expect(await held()).toEqual(before);
	});
});

test.describe('how far a ledger reaches', () => {
	test('from the first day of the oldest month to the newest day, every index asked at once, and no engine started', async () => {
		const { fetcher, asked } = recorded();
		let inFlight = 0;
		let mostInFlight = 0;
		const watched: Fetcher = async (url, init) => {
			inFlight += 1;
			mostInFlight = Math.max(mostInFlight, inFlight);
			try {
				return await fetcher(url, init);
			} finally {
				inFlight -= 1;
			}
		};
		const engine = counted();
		expect(await readReach(freshPage(watched, engine), LEDGER)).toEqual({
			state: 'ok',
			first: '2026-08-01',
			through: '2026-09-05',
			lastRows: { period: 'daily', covers: '2026-09-05' },
			fault: null
		});
		expect(asked.map((one) => one.path).sort()).toEqual([DAILY_INDEX, MONTHLY_INDEX, YEARLY_INDEX].sort());
		expect(mostInFlight, 'the indexes were asked for one after the other').toBe(3);
		expect(engine.opened()).toBe(0);
	});

	test('from 1 January of the oldest packed year, when the ledger packs years', async () => {
		const { fetcher } = recorded({}, YEAR_STATE);
		const engine = counted();
		expect(await readReach(freshPage(fetcher, engine), LEDGER)).toEqual({
			state: 'ok',
			first: '2026-01-01',
			through: '2027-01-01',
			lastRows: { period: 'yearly', covers: '2026' },
			fault: null
		});
		expect(engine.opened()).toBe(0);
	});

	test('a yearly.json this build will not act on leaves what the other two name, and the console says why', async () => {
		const { fetcher } = recorded({ [YEARLY_INDEX]: reshaped({ version: '2099-01-01' }) }, YEAR_STATE);
		const { result, warned } = await warnings(() => readReach(freshPage(fetcher), LEDGER));
		expect(result).toEqual({ state: 'ok', first: '2027-01-01', through: '2027-01-01', lastRows: null, fault: null });
		expect(warned.join('\n')).toMatch(/^\[ledger\] host-fingerprint: yearly\.json .*reaches back only to 2027-01-01/);
	});

	test('with no monthly.json, it reaches back to the oldest day daily.json names, and names index-missing once', async () => {
		const { fetcher } = recorded({ [MONTHLY_INDEX]: { status: 404 } });
		const { result, warned } = await warnings(() => readReach(freshPage(fetcher), LEDGER));
		expect(result).toEqual({ state: 'ok', first: '2026-08-31', through: '2026-09-05', lastRows: { period: 'daily', covers: '2026-09-05' }, fault: 'index-missing' });
		expect(warned).toEqual([
			`[ledger] index-missing host-fingerprint state/${MONTHLY_INDEX}: it is not there, though daily.json is. ` +
				'Run the upkeep again to write it; it lists nothing until a month is packed.'
		]);
	});

	const unread: [string, Rule][] = [
		['stamped newer than this build', reshaped({ version: '2099-01-01' })],
		['not JSON', { status: 200, body: new TextEncoder().encode('{"entries": [') }],
		['a refused fetch', 'throw']
	];
	for (const [what, rule] of unread) {
		test(`a monthly.json that is ${what} leaves the days daily.json names, and the console says why`, async () => {
			const { fetcher } = recorded({ [MONTHLY_INDEX]: rule });
			const { result, warned } = await warnings(() => readReach(freshPage(fetcher), LEDGER));
			expect(result).toEqual({ state: 'ok', first: '2026-08-31', through: '2026-09-05', lastRows: { period: 'daily', covers: '2026-09-05' }, fault: null });
			expect(warned.join('\n')).toMatch(/^\[ledger\] host-fingerprint: monthly\.json .*reaches back only to 2026-08-31/);
		});

		test(`a daily.json that is ${what} is unreachable, with no day, and the console says why`, async () => {
			const { fetcher } = recorded({ [DAILY_INDEX]: rule });
			const engine = counted();
			const { result, warned } = await warnings(() => readReach(freshPage(fetcher, engine), LEDGER));
			expect(result).toStrictEqual({ state: 'unreachable' });
			expect(warned.join('\n')).toMatch(/^\[ledger\] host-fingerprint: daily\.json /);
			expect(engine.opened()).toBe(0);
		});
	}

	/** Every index the fixture's ledger has, as one that names nothing. */
	const NAMES_NOTHING: Record<string, Rule> = Object.fromEntries(
		[DAILY_INDEX, MONTHLY_INDEX, YEARLY_INDEX].map((index): [string, Rule] => [index, reshaped({ entries: [] })])
	);

	test('a ledger whose indexes name no day is quiet', async () => {
		const { fetcher } = recorded(NAMES_NOTHING);
		expect(await readReach(freshPage(fetcher), LEDGER)).toStrictEqual({ state: 'quiet' });
	});

	test('a ledger with no daily.json is missing, not packed', async () => {
		const { fetcher } = recorded({ [DAILY_INDEX]: { status: 404 } });
		const { result } = await warnings(() => readReach(freshPage(fetcher), LEDGER));
		expect(result).toStrictEqual({ state: 'missing', fault: 'not-packed' });
	});

	test('it refuses a ledger outside the closed set, and asks for nothing', async () => {
		const { fetcher, asked } = recorded();
		await expect(readReach(freshPage(fetcher), 'state/../../secrets' as typeof LEDGER)).rejects.toThrow(SliceRequestError);
		expect(asked).toEqual([]);
	});

	test('a slice on the same page agrees with it, and reads no index again', async () => {
		const { fetcher, asked } = recorded();
		const page = freshPage(fetcher);
		const reach = await readReach(page, LEDGER);
		expect(reach).toMatchObject({ state: 'ok' });
		if (reach.state !== 'ok') return;
		// Up to 2026-09-03: 2026-09-04 is the fixture's hole.
		expect(await readSlice(page, LEDGER, ask(reach.first, '2026-09-03'))).toMatchObject({
			state: 'ok',
			through: reach.through
		});
		expect(asked.filter((one) => one.path.endsWith('.json')).map((one) => one.path).sort()).toEqual(
			[DAILY_INDEX, MONTHLY_INDEX, YEARLY_INDEX].sort()
		);
	});

	const nothings: [SliceResult['state'], Record<string, Rule>][] = [
		['missing', { [DAILY_INDEX]: { status: 404 } }],
		['quiet', NAMES_NOTHING],
		['unreachable', { [DAILY_INDEX]: reshaped({ version: '2099-01-01' }) }]
	];
	for (const [state, rules] of nothings) {
		test(`where a slice on the same page is ${state}, so is the reach`, async () => {
			const page = freshPage(recorded(rules).fetcher);
			const { result: reach } = await warnings(() => readReach(page, LEDGER));
			const { result: drawn } = await warnings(() => readSlice(page, LEDGER, ask('2026-09-01', '2026-09-02')));
			expect([reach.state, drawn.state]).toEqual([state, state]);
		});
	}
});

/** A copy of the fixture's state tree in a fresh temporary folder, less the files named. */
function fixtureTreeWithout(...without: string[]): string {
	const root = mkdtempSync(path.join(tmpdir(), 'idhazh-door-'));
	cpSync(STATE, root, { recursive: true });
	for (const relative of without) rmSync(path.join(root, ...relative.split('/')));
	return root;
}

test.describe('THE ORACLE for a missing file: a name, the state it draws, and one line', () => {
	/** Each fault: what the tree lacks, a span that meets it, the answer, the reach, and the path its line names. */
	const faults = [
		{
			fault: 'not-packed',
			without: [DAILY_INDEX],
			span: ['2026-09-01', '2026-09-02'],
			answer: { state: 'missing', rows: [], fault: 'not-packed' },
			reach: { state: 'missing', fault: 'not-packed' },
			names: DAILY_INDEX
		},
		{
			fault: 'index-missing',
			without: [MONTHLY_INDEX],
			span: ['2026-08-30', '2026-09-01'],
			answer: { state: 'unreachable', rows: [], at: '2026-08-30', fault: 'index-missing' },
			reach: { state: 'ok', first: '2026-08-31', through: '2026-09-05', lastRows: { period: 'daily', covers: '2026-09-05' }, fault: 'index-missing' },
			names: MONTHLY_INDEX
		},
		{
			fault: 'file-missing',
			without: [dayFile('2026-09-02')],
			span: ['2026-09-01', '2026-09-02'],
			answer: { state: 'unreachable', rows: [], at: '2026-09-02', fault: 'file-missing' },
			reach: { state: 'ok', first: '2026-08-01', through: '2026-09-05', lastRows: { period: 'daily', covers: '2026-09-05' }, fault: null },
			names: dayFile('2026-09-02')
		},
		{
			fault: 'day-missing',
			without: [],
			span: ['2026-09-02', '2026-09-05'],
			answer: { state: 'unreachable', rows: [], at: '2026-09-04', fault: 'day-missing' },
			reach: { state: 'ok', first: '2026-08-01', through: '2026-09-05', lastRows: { period: 'daily', covers: '2026-09-05' }, fault: null },
			names: DAILY_INDEX
		}
	] as const;

	test('the four are the whole list, in its order', () => {
		expect(faults.map((one) => one.fault)).toEqual([...LEDGER_FAULTS]);
	});

	for (const one of faults) {
		test(`${one.fault}: both entry points answer it, and a page prints its one line once`, async () => {
			const rules: Record<string, Rule> = Object.fromEntries(
				one.without.map((relative): [string, Rule] => [relative, { status: 404 }])
			);
			const page = freshPage(recorded(rules).fetcher);
			const [from, to] = one.span;
			const browser = await warnings(async () => [
				await readSlice(page, LEDGER, ask(from, to)),
				await readSlice(page, LEDGER, ask(from, to)),
				await readReach(page, LEDGER)
			]);
			expect(browser.result).toEqual([one.answer, one.answer, one.reach]);
			expect(browser.warned).toHaveLength(1);
			expect(browser.warned[0].startsWith(`[ledger] ${one.fault} ${LEDGER} state/${one.names}: `), browser.warned[0]).toBe(true);
			if (one.fault === 'not-packed') {
				expect(browser.warned[0]).toBe(`[ledger] not-packed host-fingerprint state/compact/host-fingerprint/index/daily.json: This record is not packed yet.`);
			}

			const root = fixtureTreeWithout(...one.without);
			try {
				const disk = await warnings(() => sliceFromDisk(root, LEDGER, ask(from, to)));
				expect(disk.result).toEqual(one.answer);
				expect(disk.warned).toEqual(browser.warned);
				const { result: reach } = await warnings(() => reachFromDisk(root, LEDGER));
				expect(reach).toEqual(one.reach);
			} finally {
				rmSync(root, { recursive: true, force: true });
			}
		});
	}

	test('a reach and a slice that meet one fault on a page print it once between them', async () => {
		const page = freshPage(recorded({ [MONTHLY_INDEX]: { status: 404 } }).fetcher);
		const { warned } = await warnings(async () => {
			await readReach(page, LEDGER);
			return readSlice(page, LEDGER, ask('2026-08-30', '2026-09-01'));
		});
		expect(warned).toHaveLength(1);
		expect(warned[0]).toContain(`index-missing ${LEDGER} state/${MONTHLY_INDEX}`);
	});

	test('index-missing names yearly.json too, at both entry points, in one line', async () => {
		// monthly.json names 2026-08, so a span from July reaches back past it and asks for yearly.json.
		const span = ask('2026-07-30', '2026-08-02');
		const page = freshPage(recorded({ [YEARLY_INDEX]: { status: 404 } }).fetcher);
		const browser = await warnings(async () => ({
			drawn: await readSlice(page, LEDGER, span),
			reach: await readReach(page, LEDGER)
		}));
		expect(browser.result).toEqual({
			drawn: { state: 'unreachable', rows: [], at: '2026-07-30', fault: 'index-missing' },
			reach: { state: 'ok', first: '2026-08-01', through: '2026-09-05', lastRows: { period: 'daily', covers: '2026-09-05' }, fault: 'index-missing' }
		});
		expect(browser.warned).toEqual([
			`[ledger] index-missing ${LEDGER} state/${YEARLY_INDEX}: it is not there, though daily.json is. ` +
				'Run the upkeep again to write it; it lists nothing until a year is packed.'
		]);
		const root = fixtureTreeWithout(YEARLY_INDEX);
		try {
			const disk = await warnings(() => sliceFromDisk(root, LEDGER, span));
			expect(disk.result).toEqual(browser.result.drawn);
			expect(disk.warned).toEqual(browser.warned);
			const { result: reach } = await warnings(() => reachFromDisk(root, LEDGER));
			expect(reach).toEqual(browser.result.reach);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

test.describe('an empty monthly.json or yearly.json is a gap the design expects: nothing leads to a file that is not there', () => {
	const EMPTY_MONTHS = compactIndex(LEDGER, 'monthly', []);

	test('a span that starts before the oldest daily day, and the reach, ask the site for no file it lacks', async () => {
		const { fetcher, asked } = recorded({ [MONTHLY_INDEX]: { status: 200, body: encoded(EMPTY_MONTHS) } });
		const page = freshPage(fetcher);
		const { result: drawn, warned } = await warnings(() => readSlice(page, LEDGER, ask('2026-08-30', '2026-09-02')));
		const { result: reach } = await warnings(() => readReach(page, LEDGER));
		expect(drawn).toMatchObject({ state: 'ok', first: '2026-08-31' });
		expect(reach).toEqual({ state: 'ok', first: '2026-08-31', through: '2026-09-05', lastRows: { period: 'daily', covers: '2026-09-05' }, fault: null });
		expect(asked.filter((one) => one.path.endsWith('.json')).map((one) => one.path).sort()).toEqual([DAILY_INDEX, MONTHLY_INDEX, YEARLY_INDEX].sort());
		expect(asked.filter((one) => one.answered !== 200)).toEqual([]);
		for (const fault of LEDGER_FAULTS) expect(warned.join('\n')).not.toContain(` ${fault} `);
	});

	test('at build time too, counted by a byte source that records every file it could not find', async () => {
		const root = fixtureTreeWithout(MONTHLY_INDEX);
		writeFileSync(path.join(root, ...MONTHLY_INDEX.split('/')), JSON.stringify(EMPTY_MONTHS));
		try {
			const disk = diskBytes(root);
			const notThere: string[] = [];
			const noted = (relative: string, bytes: Uint8Array | null): Uint8Array | null => {
				if (bytes === null) notThere.push(relative);
				return bytes;
			};
			const counting: ByteSource = {
				index: async (relative) => noted(relative, await disk.index(relative)),
				data: async (relative, version) => noted(relative, await disk.data(relative, version))
			};
			const page = pageKeeper(counting, counted().open, configuredCatalog);
			const { result: drawn } = await warnings(() => readSlice(page, LEDGER, ask('2026-08-30', '2026-09-02')));
			const { result: reach } = await warnings(() => readReach(page, LEDGER));
			expect([drawn.state, reach.state]).toEqual(['ok', 'ok']);
			expect(notThere).toEqual([]);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

test.describe('THE ORACLE for a period with no file: an empty day is quiet, a lost day is named, and neither is fetched', () => {
	test('a span across them returns the other days\' rows and names the lost day, the same both ways', async () => {
		const span = ask('2026-09-01', '2026-09-05');
		const { fetcher, asked } = recorded(servedWithNoFile());
		const engine = counted();
		const { result: browser, warned } = await warnings(() => readSlice(freshPage(fetcher, engine), LEDGER, span));
		const root = fixtureTreeWithout(dayFile(EMPTY_DAY.covers));
		try {
			writeFileSync(path.join(root, ...DAILY_INDEX.split('/')), JSON.stringify(compactIndex(LEDGER, 'daily', withNoFile())));
			const { result: disk, warned: more } = await warnings(() => sliceFromDisk(root, LEDGER, span));
			expect(disk, [...warned, ...more].join('\n')).toMatchObject({ state: 'ok', through: '2026-09-05', lostDays: ['2026-09-04'] });
			expect(browser).toEqual(disk);
			expect(rowsPerDay(disk)).toEqual({ '2026-09-01': 3, '2026-09-02': 2, '2026-09-05': 2 });
			expect(more).toEqual([]);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
		expect(dataAsked(asked).sort()).toEqual([dayFile('2026-09-01'), dayFile('2026-09-02'), dayFile('2026-09-05')]);
		expect(engine.registered).toHaveLength(3);
		expect(warned).toEqual([]);
	});

	test('a span of only an empty and a lost day is quiet, names the lost day, and starts no engine', async () => {
		const { fetcher, asked } = recorded(servedWithNoFile());
		const engine = counted();
		expect(await readSlice(freshPage(fetcher, engine), LEDGER, ask('2026-09-03', '2026-09-04'))).toEqual({
			state: 'quiet',
			rows: [],
			first: '2026-09-03',
			through: '2026-09-05',
			lostDays: ['2026-09-04'],
			setAside: {}
		});
		expect(dataAsked(asked)).toEqual([]);
		expect(engine.opened()).toBe(0);
	});

	test('a span names each period whose packing set files aside, with how many, beside the lost day', async () => {
		const records = withNoFile().map((entry) =>
			entry.covers === LOST_DAY.covers ? { ...entry, set_aside: 2 } : entry.covers === '2026-09-05' ? { ...entry, set_aside: 1 } : entry
		);
		const { fetcher } = recorded(servedWithNoFile(records));
		const result = await readSlice(freshPage(fetcher), LEDGER, ask('2026-09-01', '2026-09-05'));
		expect(result).toMatchObject({ state: 'ok', lostDays: ['2026-09-04'] });
		if (result.state === 'ok') expect(result.setAside).toEqual({ '2026-09-04': 2, '2026-09-05': 1 });
	});

	// Days the packing could really have recorded lost: the month file holds no row before
	// 2026-08-30, and the year file none on 2026-09-03 or 2026-09-04.
	const coarser: { period: Exclude<Period, 'daily'>; state: string; span: SliceOptions; lost: string[]; perDay: Record<string, number>; file: string }[] = [
		{
			period: 'monthly',
			state: STATE,
			span: ask('2026-08-29', '2026-09-01'),
			lost: ['2026-08-29'],
			perDay: { '2026-08-30': 2, '2026-08-31': 1, '2026-09-01': 3 },
			file: dataPath(LEDGER, 'monthly', '2026-08')
		},
		{
			period: 'yearly',
			state: YEAR_STATE,
			span: ask('2026-09-02', '2026-09-05'),
			lost: ['2026-09-03', '2026-09-04'],
			perDay: { '2026-09-02': 2, '2026-09-05': 2 },
			file: dataPath(LEDGER, 'yearly', '2026')
		}
	];
	for (const one of coarser) {
		test(`a day a ${one.period} entry lists as lost is named, and the rest of its file is read`, async () => {
			const { fetcher, asked } = recorded(
				{ [indexPath(LEDGER, one.period)]: reshaped({ entries: fixtureEntries(one.period, one.state).map((entry) => ({ ...entry, lost_days: one.lost })) }) },
				one.state
			);
			const { result, warned } = await warnings(() => readSlice(freshPage(fetcher), LEDGER, one.span));
			expect(result, warned.join('\n')).toMatchObject({ state: 'ok', lostDays: one.lost });
			expect(rowsPerDay(result)).toEqual(one.perDay);
			expect(dataAsked(asked)).toContain(one.file);
		});
	}

	test('an empty or a lost day is a day the ledger reaches, newest day included', async () => {
		const newestLost = withNoFile([{ ...LOST_DAY, covers: '2026-09-06' }]);
		const { fetcher } = recorded(servedWithNoFile(newestLost));
		const page = freshPage(fetcher);
		expect(await readReach(page, LEDGER)).toEqual({ state: 'ok', first: '2026-08-01', through: '2026-09-06', lastRows: { period: 'daily', covers: '2026-09-05' }, fault: null });
		expect(await readSlice(page, LEDGER, ask('2026-09-06', '2026-09-06'))).toEqual({
			state: 'quiet',
			rows: [],
			first: '2026-09-06',
			through: '2026-09-06',
			lostDays: ['2026-09-06'],
			setAside: {}
		});
	});

	const broken: [string, Record<string, unknown>][] = [
		['a state the contract does not declare', { state: 'missing' }],
		['a byte count', { bytes: 7950 }],
		['a row count', { rows: 2 }],
		['a file digest', { file_sha256: 'a'.repeat(64) }],
		['lost_days on a day', { lost_days: ['2026-09-04'] }],
		['a set_aside that is not a count', { set_aside: -1 }]
	];
	for (const [what, patch] of broken) {
		test(`daily coverage with ${what} is refused without fetching data`, async () => {
			const index = compactIndex(LEDGER, 'daily', withNoFile());
			const coverage = index.coverage.map((one) => (one.covers === LOST_DAY.covers ? { ...one, ...patch } : one));
			const { fetcher, asked } = recorded({ [DAILY_INDEX]: { status: 200, body: encoded({ ...index, coverage }) } });
			const { result, warned } = await warnings(() => readSlice(freshPage(fetcher), LEDGER, ask('2026-09-01', '2026-09-05')));
			expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-09-01', fault: null });
			expect(dataAsked(asked)).toEqual([]);
			expect(warned.join('\n')).toContain(`(${LOST_DAY.covers})`);
		});
	}

	const strayLostDays: [string, string[]][] = [
		['a day of another month', ['2026-09-01']],
		['no calendar day', ['2026-08-32']],
		['days out of order', ['2026-08-30', '2026-08-29']]
	];
	for (const [what, lost] of strayLostDays) {
		test(`a monthly index whose lost_days names ${what} is one this build will not act on`, async () => {
			const { fetcher } = recorded({
				[MONTHLY_INDEX]: reshaped({ entries: fixtureEntries('monthly').map((entry) => ({ ...entry, lost_days: lost })) })
			});
			const { result, warned } = await warnings(() => readSlice(freshPage(fetcher), LEDGER, ask('2026-08-29', '2026-09-01')));
			expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-08-29', fault: null });
			expect(warned.join('\n')).toContain('monthly.json cannot be read: entry 0 (2026-08)');
		});
	}

	test('a monthly index whose month is marked lost is one this build will not act on: only a day is lost', async () => {
		const { fetcher } = recorded({
			[MONTHLY_INDEX]: reshaped({
				entries: [], coverage: [{ covers: '2026-08', state: 'lost' }]
			})
		});
		const { result, warned } = await warnings(() => readSlice(freshPage(fetcher), LEDGER, ask('2026-08-29', '2026-09-01')));
		expect(result).toEqual({ state: 'unreachable', rows: [], at: '2026-08-29', fault: null });
		expect(warned.join('\n')).toContain('coverage record 0 (2026-08) is lost, and only a day is');
	});
});

test.describe('THE ORACLE for ask(): a written question over chosen ledgers', () => {
	const opts = {
		ledgers: ['host-fingerprint', 'item-health'] as const,
		from: '2026-09-01',
		to: '2026-09-01',
		sql: 'SELECT h.date, h.job, i.job AS item_job FROM "host-fingerprint" h JOIN "item-health" i USING (date) ORDER BY h.shard, i.shard, h.job, i.job',
		maxChars: 1000,
		maxRows: 3,
		maxFetchBytes: 100_000_000, maxFiles: 128
	};

	test('a join over two selected ledgers returns exactly the committed rows, capped', async () => {
		const { fetcher } = recorded();
		const answer = await readAsk(freshPage(fetcher), opts);
		expect(answer).toMatchObject({ state: 'ok', capped: true });
		if (answer.state !== 'ok') return;
		expect(answer.columns.map((column) => column.name)).toEqual(['date', 'job', 'item_job']);
		expect(answer.rows).toEqual(expectedAnswer('join-two-ledgers'));
		expect(answer.rows).toHaveLength(opts.maxRows);
	});

	test('the next call drops the unselected ledger view', async () => {
		const page = freshPage(recorded().fetcher);
		expect((await readAsk(page, opts)).state).toBe('ok');
		const answer = await readAsk(page, { ...opts, ledgers: ['host-fingerprint'], sql: 'SELECT * FROM "item-health"', maxRows: 10 });
		expect(answer).toMatchObject({ state: 'refused', because: { kind: 'engine-error' } });
	});

	test('a byte ceiling refuses before any data file is fetched', async () => {
		const { fetcher, asked } = recorded();
		const answer = await readAsk(freshPage(fetcher), { ...opts, maxFetchBytes: 1, maxFiles: 128});
		expect(answer).toMatchObject({ state: 'refused', because: { kind: 'over-ceiling' } });
		expect(dataAsked(asked)).toEqual([]);
	});

	test('additional written-question oracle cases match committed answers', async () => {
		const page = freshPage(recorded().fetcher);
		const cases = [
			{ name: 'order-by-cap', sql: 'SELECT date, shard FROM "host-fingerprint" WHERE date=\'2026-09-01\' ORDER BY shard DESC', maxRows: 2 },
			{ name: 'trailing-comment', sql: 'SELECT 1 AS one -- done', maxRows: 10 },
			{ name: 'semicolon-comment', sql: 'SELECT 1 AS one; -- done', maxRows: 10 },
			{ name: 'typed-values', sql: "SELECT sum(cores) AS total, 1.5 AS decimal_value, DATE '2026-09-01' AS day_value, [1,2] AS list_value, {'a':1} AS struct_value FROM \"host-fingerprint\"", maxRows: 10 },
			{ name: 'summarize', sql: 'SUMMARIZE SELECT * FROM "host-fingerprint"', maxRows: 3 },
			{ name: 'explain', sql: 'EXPLAIN SELECT 1 AS one', maxRows: 10 },
			{ name: 'duplicate-id', sql: 'SELECT h.shard AS id, i.shard AS id FROM "host-fingerprint" h JOIN "item-health" i USING (date) ORDER BY h.shard, i.shard', maxRows: 3 }
		];
		for (const one of cases) {
			const answer = await readAsk(page, { ...opts, sql: one.sql, maxRows: one.maxRows });
			expect(answer, one.name).toMatchObject({ state: 'ok' });
			if (answer.state === 'ok') expect(answer.rows, one.name).toEqual(expectedAnswer(one.name));
		}
	});

	test('a selection with no file in the span is quiet', async () => {
		const answer = await readAsk(freshPage(recorded().fetcher), {
			ledgers: ['host-fingerprint', 'item-health'],
			from: '2026-09-06',
			to: '2026-09-06',
			sql: 'SELECT count(*) AS rows FROM "host-fingerprint"',
			maxChars: 100,
			maxRows: 10,
			maxFetchBytes: 100_000_000, maxFiles: 128
		});
		expect(answer).toMatchObject({ state: 'quiet' });
	});

	test('a question over an empty and a lost day fetches neither, and counts the other days', async () => {
		const { fetcher, asked } = recorded(servedWithNoFile());
		const answer = await readAsk(freshPage(fetcher), {
			...opts,
			ledgers: ['host-fingerprint'],
			from: '2026-09-01',
			to: '2026-09-05',
			sql: 'SELECT date, count(*) AS n FROM "host-fingerprint" GROUP BY date ORDER BY date',
			maxRows: 10
		});
		expect(answer).toMatchObject({
			state: 'ok',
			rows: [
				{ date: '2026-09-01', n: '3' },
				{ date: '2026-09-02', n: '2' },
				{ date: '2026-09-05', n: '2' }
			]
		});
		expect(dataAsked(asked).sort()).toEqual([dayFile('2026-09-01'), dayFile('2026-09-02'), dayFile('2026-09-05')]);
	});

	test('an answer names what each chosen ledger is missing in its span, and a ledger missing nothing is not named', async () => {
		const records = withNoFile().map((entry) =>
			entry.covers === LOST_DAY.covers ? { ...entry, set_aside: 2 } : entry.covers === '2026-09-05' ? { ...entry, set_aside: 1 } : entry
		);
		const page = freshPage(recorded(servedWithNoFile(records)).fetcher);
		const question = { ...opts, sql: 'SELECT count(*) AS rows FROM "host-fingerprint"', maxRows: 10 };
		const across = await readAsk(page, { ...question, ledgers: ['host-fingerprint'], from: '2026-09-01', to: '2026-09-05' });
		expect(across).toMatchObject({ state: 'ok' });
		if (across.state === 'ok') {
			expect(across.gaps).toEqual([
				{ ledger: 'host-fingerprint', lostDays: ['2026-09-04'], setAside: { '2026-09-04': 2, '2026-09-05': 1 } }
			]);
		}
		// item-health keeps every row of 2026-09-05, so only host-fingerprint is named.
		const both = await readAsk(page, { ...question, ledgers: ['host-fingerprint', 'item-health'], from: '2026-09-05', to: '2026-09-05' });
		expect(both).toMatchObject({ state: 'ok', gaps: [{ ledger: 'host-fingerprint', lostDays: [], setAside: { '2026-09-05': 1 } }] });
		// A span of nothing but the lost day runs no query, and its quiet answer still names it.
		const lostOnly = await readAsk(page, { ...question, ledgers: ['host-fingerprint'], from: '2026-09-04', to: '2026-09-04' });
		expect(lostOnly).toMatchObject({ state: 'quiet', gaps: [{ ledger: 'host-fingerprint', lostDays: ['2026-09-04'], setAside: { '2026-09-04': 2 } }] });
	});

	test('a selected ledger whose newest days have no file answers an empty view over the newest file it has', async () => {
		const lostNewest = withNoFile().map((entry) =>
			entry.covers === '2026-09-05' ? { ...LOST_DAY, covers: '2026-09-05' } : entry
		);
		const { fetcher, asked } = recorded(servedWithNoFile(lostNewest));
		const answer = await readAsk(freshPage(fetcher), {
			...opts,
			ledgers: ['host-fingerprint', 'item-health'],
			from: '2026-09-05',
			to: '2026-09-05',
			sql: 'SELECT count(*) AS rows FROM "host-fingerprint"',
			maxRows: 10
		});
		expect(answer).toMatchObject({ state: 'ok', rows: [{ rows: '0' }] });
		expect(dataAsked(asked)).toContain(dayFile('2026-09-02'));
		expect(dataAsked(asked)).not.toContain(dayFile('2026-09-05'));
	});

	test('a zero-row answer is quiet and still names every column and its type', async () => {
		const page = freshPage(recorded().fetcher);
		const one = { ...opts, ledgers: ['host-fingerprint'] as const, maxRows: 1 };
		const full = await readAsk(page, { ...one, sql: 'SELECT * FROM "host-fingerprint"' });
		const none = await readAsk(page, { ...one, sql: 'SELECT * FROM "host-fingerprint" WHERE false' });
		expect(full.state).toBe('ok');
		expect(none.state).toBe('quiet');
		if (full.state !== 'ok' || none.state !== 'quiet') return;
		expect(none.columns.map((column) => column.name)).toEqual(expect.arrayContaining([...columns]));
		expect(none.columns).toEqual(full.columns);
	});

	test('a month file the span starts inside answers only the days the span asked for', async () => {
		const { fetcher, asked } = recorded();
		const answer = await readAsk(freshPage(fetcher), {
			...opts,
			ledgers: [LEDGER],
			from: '2026-08-31',
			to: '2026-09-01',
			sql: 'SELECT covers, run_id, job, shard FROM "host-fingerprint" ORDER BY covers, run_id, job, shard',
			maxRows: 20
		});
		expect(answer).toMatchObject({ state: 'ok', capped: false, cut: [] });
		if (answer.state !== 'ok') return;
		expect(answer.rows).toEqual(expectedAnswer('month-edge'));
		expect(dataAsked(asked)).toEqual([dataPath(LEDGER, 'monthly', '2026-08'), dataPath(LEDGER, 'daily', '2026-09-01')]);
	});

	test('two calls made at once over different ledgers run one after the other', async () => {
		const page = freshPage(recorded().fetcher);
		const count = (ledger: 'host-fingerprint' | 'item-health') =>
			readAsk(page, { ...opts, ledgers: [ledger], sql: `SELECT count(*) AS rows FROM "${ledger}"`, maxRows: 10 });
		const [host, item] = await Promise.all([count('host-fingerprint'), count('item-health')]);
		expect(host.state).toBe('ok');
		expect(item.state).toBe('ok');
	});

	test('a ledger the call did not select names no table', async () => {
		const answer = await readAsk(freshPage(recorded().fetcher), { ...opts, ledgers: ['host-fingerprint'], sql: 'SELECT * FROM "summary-quality-evals"', maxRows: 10 });
		expect(answer).toMatchObject({ state: 'refused', because: { kind: 'engine-error' } });
		if (answer.state === 'refused' && answer.because.kind === 'engine-error') {
			expect(answer.because.message).toContain('summary-quality-evals');
		}
	});

	test('empty published ledger is missing, and broken coarser indexes are unreachable', async () => {
		const empty = { version: COMPACT_INDEX_STAMP, ledger: LEDGER, period: 'daily', entries: [], coverage: [] };
		const missing = await readAsk(freshPage(recorded({
			[DAILY_INDEX]: { status: 200, body: encoded(empty) },
			[MONTHLY_INDEX]: { status: 200, body: encoded({ ...empty, period: 'monthly' }) },
			[YEARLY_INDEX]: { status: 200, body: encoded({ ...empty, period: 'yearly' }) }
		}).fetcher), { ...opts, ledgers: ['host-fingerprint', 'item-health'] });
		expect(missing).toEqual({ state: 'missing', ledger: 'host-fingerprint' });

		const absent = await readAsk(freshPage(recorded({ [MONTHLY_INDEX]: { status: 404 } }).fetcher), opts);
		expect(absent).toMatchObject({ state: 'unreachable', ledger: 'host-fingerprint', at: '2026-09-01', fault: 'index-missing' });
		const refused = await readAsk(freshPage(recorded({ [MONTHLY_INDEX]: reshaped({ version: '2099-01-01' }) }).fetcher), opts);
		expect(refused).toMatchObject({ state: 'unreachable', ledger: 'host-fingerprint', at: '2026-09-01', fault: 'index-missing' });
	});

	test('a ledger whose packed days hold no rows answers through an empty view over its zero-row file', async () => {
		const zeroRows = bytesOf(dataPath('item-health', 'daily', '2026-09-03'));
		const index = (period: Period, entries: CompactEntry[]): Rule => ({
			status: 200,
			body: encoded({ version: COMPACT_INDEX_STAMP, ledger: 'item-health', period, entries, coverage: [] })
		});
		const page = freshPage(recorded({
			[indexPath('item-health', 'daily')]: index('daily', [{ covers: '2026-09-01', rows: 0, bytes: zeroRows.byteLength }]),
			[indexPath('item-health', 'monthly')]: index('monthly', []),
			[indexPath('item-health', 'yearly')]: index('yearly', []),
			[dataPath('item-health', 'daily', '2026-09-01')]: { status: 200, body: zeroRows }
		}).fetcher);
		const both = { ...opts, ledgers: ['host-fingerprint', 'item-health'] as const, maxRows: 10 };
		// host-fingerprint keeps its 3 rows of 2026-09-01 beside the empty view.
		expect(await readAsk(page, { ...both, sql: 'SELECT count(*) AS rows FROM "host-fingerprint"' })).toMatchObject({
			state: 'ok',
			rows: [{ rows: '3' }]
		});
		const empty = await readAsk(page, { ...both, sql: 'SELECT * FROM "item-health"' });
		expect(empty.state).toBe('quiet');
		if (empty.state === 'quiet') expect(empty.columns.map((column) => column.name)).toEqual(expect.arrayContaining([...columns]));
	});

	test('a selected ledger with no file to take its columns from answers missing, and reaches no engine as an empty view', async () => {
		const index = (period: Period): Rule => ({
			status: 200,
			body: encoded({ version: COMPACT_INDEX_STAMP, ledger: 'item-health', period, entries: [], coverage: [] })
		});
		const page = freshPage(recorded({
			[indexPath('item-health', 'daily')]: index('daily'),
			[indexPath('item-health', 'monthly')]: index('monthly'),
			[indexPath('item-health', 'yearly')]: index('yearly')
		}).fetcher);
		const answer = await readAsk(page, {
			...opts,
			ledgers: ['host-fingerprint', 'item-health'],
			from: '2026-09-05',
			to: '2026-09-06',
			sql: 'SELECT count(*) AS rows FROM "host-fingerprint"',
			maxRows: 10
		});
		expect(answer).toEqual({ state: 'missing', ledger: 'item-health' });
	});

	test('a bad statement is refused before the engine starts', async () => {
		const engine = counted();
		const page = freshPage(recorded().fetcher, engine);
		expect(await readAsk(page, { ...opts, sql: 'SELECT 1; DROP VIEW "host-fingerprint"' })).toEqual({
			state: 'refused',
			because: { kind: 'statements', count: 2 }
		});
		expect(await readAsk(page, { ...opts, sql: 'CREATE TABLE t AS SELECT 1' })).toEqual({
			state: 'refused',
			because: { kind: 'not-read-only', word: 'CREATE' }
		});
		expect(await readAsk(page, { ...opts, sql: 'SELECT 12345', maxChars: 6 })).toEqual({
			state: 'refused',
			because: { kind: 'too-long', chars: 12, max: 6 }
		});
		expect(engine.opened()).toBe(0);
	});
});
