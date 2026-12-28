import { expect, test } from '@playwright/test';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ledgerCopy, publishedLedgers } from '../scripts/published-ledgers.mjs';
import { siteKeepsFrom } from '../src/lib/data/site-window';
import { COMPACT_INDEX_STAMP, compactPeriods, type CompactIndex } from '../src/lib/data/compact-index';
import { daysBetween } from '../src/lib/data/slice';
import { sliceFromDisk } from '../src/lib/server/ledger-disk';
import { buildFeedLedgers, FEED_LEDGERS, stageFeedLedgers } from './support/feed-ledgers';
import { compactIndex } from './support/ledger-lifecycle';
import { ledgerFolders } from '../scripts/ledger-prefixes.mjs';
import { ledgerFolder } from '../src/lib/data/slice-reader';
import { configuredCatalog } from '../src/lib/data/configured-catalog';
import { projectDay } from '../src/lib/payload/project';
import { HOT_STORIES_PATH } from '../../packages/common-contracts/src/schemas/hot-stories.schema';

/**
 * Which files of `state/` the build copies for a published ledger, and when it stops.
 *
 * `scripts/published-ledgers.mjs` reads each consented ledger's three indexes and
 * lists what they name; `stage-publication.mjs` stages that list. Each case below
 * writes a small state tree holding one fault, or one stage of a ledger's life,
 * and reads the answer, so none of them needs a site build.
 */

/** A state tree under this test's own output directory: path under the root -> text. */
function aStateTree(files: Record<string, string>, name = 'state'): string {
	const root = test.info().outputPath(name);
	for (const [path, text] of Object.entries(files)) {
		const file = join(root, ...path.split('/'));
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, text);
	}
	return root;
}

/** An index as the compaction writes one, naming these periods. */
function anIndex(ledger: string, period: 'daily' | 'monthly' | 'yearly', covers: string[]): string {
	const entries = covers.map((each) => ({ bytes: 4, covers: each, rows: 1 }));
	return `${JSON.stringify(compactIndex(ledger, period, entries), null, 2)}\n`;
}

function coversIn(index: string): string[] {
	const held: CompactIndex = JSON.parse(index);
	return compactPeriods(held).map((record) => record.covers);
}

/** A whole ledger: all indexes, every file they name, and a stray file no index names. */
function aWholeLedger(ledger: string): Record<string, string> {
	return {
		[`compact/${ledger}/index/daily.json`]: anIndex(ledger, 'daily', ['2026-09-01', '2026-09-02']),
		[`compact/${ledger}/index/monthly.json`]: anIndex(ledger, 'monthly', ['2026-08']),
		[`compact/${ledger}/index/yearly.json`]: anIndex(ledger, 'yearly', ['2025']),
		[`compact/${ledger}/daily/2026/09/01.parquet`]: 'PAR1',
		[`compact/${ledger}/daily/2026/09/02.parquet`]: 'PAR1',
		[`compact/${ledger}/monthly/2026/08.parquet`]: 'PAR1',
		[`compact/${ledger}/yearly/2025/2025.parquet`]: 'PAR1',
		[`compact/${ledger}/daily/2026/09/03.parquet`]: 'PAR1'
	};
}

test('nested current planner Parquet is staged whole and flat host paths stay unchanged', async () => {
	const source = test.info().outputPath('feed-source');
	const site = test.info().outputPath('feed-site');
	await buildFeedLedgers(source);
	const copy = stageFeedLedgers(source, site);
	for (const ledger of FEED_LEDGERS) {
		const file = `compact/feed-ingest-plan/${ledger}/daily/2026/10/20.parquet`;
		expect(copy.files).toContain(file);
		expect(readFileSync(join(site, file))).toEqual(readFileSync(join(source, file)));
	}
	expect(copy.files).toContain('compact/host-fingerprint/daily/2026/10/20.parquet');
	const host = await sliceFromDisk(site, 'host-fingerprint', {
		columns: ['cores'], from: '2026-10-20', to: '2026-10-20'
	});
	expect(host).toMatchObject({ state: 'ok', rows: [{ cores: 4 }] });

	const build = join(site, '..', 'publication-build', 'frontend');
	const publicRoot = join(build, 'public');
	const day = 'digest/2026/10/20/digest.json';
	const payload = readFileSync(join(process.cwd(), '..', 'tests', 'fixtures', 'contracts', 'digest-day', 'two-runs.json'), 'utf8');
	mkdirSync(dirname(join(publicRoot, day)), { recursive: true });
	writeFileSync(join(publicRoot, day), payload);
	const hotList = HOT_STORIES_PATH;
	mkdirSync(dirname(join(publicRoot, hotList)), { recursive: true });
	writeFileSync(join(publicRoot, hotList), '{"version":"2026-12-28"}\n');
	writeFileSync(join(publicRoot, 'publication.json'), JSON.stringify({
		version: '2026-10-20', changelog: [], dates: ['2026-10-20'],
		entries: [{ root: 'public', path: day }]
	}));
	execFileSync(process.execPath, [
		fileURLToPath(new URL('../scripts/stage-publication.mjs', import.meta.url))
	], { cwd: build, env: {
		...process.env, STATE_ROOT: source, DIGEST_ROOT: join(publicRoot, 'digest')
	} });
	const staticRoot = join(build, 'static');
	const expected = new Map([
		[day, Buffer.from(projectDay(payload))],
		['config/ledgers.json', readFileSync(join(process.cwd(), '..', 'config', 'ledgers.json'))],
		[hotList, readFileSync(join(publicRoot, hotList))],
		...copy.files.map((file): [string, Buffer] => [
			`state/${file}`, copy.indexes[file] === undefined
				? readFileSync(join(source, file))
				: Buffer.from(copy.indexes[file])
		])
	]);
	const paths = readdirSync(staticRoot, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => join(entry.parentPath, entry.name).slice(staticRoot.length + 1).replaceAll('\\', '/'))
		.sort();
	expect(paths).toEqual([...expected.keys()].sort());
	for (const [file, bytes] of expected) {
		const actual = readFileSync(join(staticRoot, file));
		expect(actual, file).toEqual(bytes);
	}
	expect(paths.filter((file) => file.startsWith('state/raw/'))).toEqual([]);
});

test('all planner ledgers are explicitly published at the browser registry prefixes', () => {
	const names = publishedLedgers();
	const folders = ledgerFolders(names);
	for (const ledger of FEED_LEDGERS) {
		expect(names).toContain(ledger);
		expect(folders[ledger]).toBe(`feed-ingest-plan/${ledger}`);
		expect(ledgerFolder(configuredCatalog, ledger)).toBe(folders[ledger]);
	}
	expect(folders['host-fingerprint']).toBe('host-fingerprint');
});

test('the disk reader resolves a nested registry prefix when reading a packed ledger', async () => {
	const source = test.info().outputPath('nested-ledger-source');
	const site = test.info().outputPath('nested-ledger-site');
	await buildFeedLedgers(source);
	stageFeedLedgers(source, site);
	const read = await sliceFromDisk(site, 'selected-articles', {
		columns: ['date'], from: '2026-10-19', to: '2026-10-20'
	});
	expect(read).toMatchObject({
		state: 'ok',
		rows: [{ date: '2026-10-19' }, { date: '2026-10-20' }]
	});
});

test('registry prefixes reject unsafe segments, unknown names and ambiguous mappings before path use', () => {
	const file = test.info().outputPath('ledgers.json');
	const entry = { name: 'selected-articles', grain: 'raw-and-compact', prefix: ['feed-ingest-plan', 'selected-articles'], publish_to_data_explorer: true };
	const registry = (entries: unknown[]) => writeFileSync(file, JSON.stringify({ families: [{
		name: 'feed-ingest-plan', lifecycle_status: 'active', description: 'Recorded selected metadata.',
		onboarded: '2026-10-21', ledgers: entries
	}] }));
	for (const prefix of [[], ['..'], ['.'], ['/absolute'], ['C:'], ['feed/dispatches'], ['feed\\dispatches'], [''], ['dispatches', 1]]) {
		registry([{ ...entry, prefix }]);
		expect(() => ledgerFolders(['selected-articles'], file)).toThrow(/prefix/);
	}
	for (const duplicate of [
		{ ...entry, prefix: ['other'] },
		{ ...entry, name: 'other' },
		{ ...entry, name: 'other', prefix: ['feed-ingest-plan'] }
	]) {
		registry([entry, duplicate]);
		expect(() => ledgerFolders(['selected-articles'], file)).toThrow(/prefix|duplicate ledger/);
	}
	registry([entry]);
	expect(() => ledgerFolders(['feed-ingest-plan-selected-articles'], file)).toThrow(/does not register/);
});

test('nested compact paths retain the requested copy window', () => {
	const folder = 'feed-ingest-plan/selected-articles';
	const tree = Object.fromEntries(Object.entries(aWholeLedger('selected-articles')).map(
		([name, text]) => [name.replace('compact/selected-articles/', `compact/${folder}/`), text]
	));
	const copy = ledgerCopy(aStateTree(tree), ['selected-articles'], 'state', 365);
	expect(copy.files).toEqual([
		`compact/${folder}/daily/2026/09/01.parquet`,
		`compact/${folder}/daily/2026/09/02.parquet`,
		`compact/${folder}/index/daily.json`,
		`compact/${folder}/index/monthly.json`,
		`compact/${folder}/index/yearly.json`,
		`compact/${folder}/monthly/2026/08.parquet`,
		`compact/${folder}/yearly/2025/2025.parquet`
	]);
	expect(copy.refused).toEqual([]);
	expect(copy.missing).toEqual([]);
});

test('the real staging script names the nested ledger, not its family, when a data file is missing', async () => {
	const folder = 'feed-ingest-plan/selected-articles';
	const source = test.info().outputPath('state');
	await buildFeedLedgers(source);
	unlinkSync(join(source, 'compact', 'feed-ingest-plan', 'selected-articles', 'daily', '2026', '10', '20.parquet'));
	const frontend = test.info().outputPath('frontend');
	mkdirSync(frontend, { recursive: true });
	const output = execFileSync(process.execPath, [
		fileURLToPath(new URL('../scripts/stage-publication.mjs', import.meta.url))
	], { cwd: frontend, encoding: 'utf8', env: {
		...process.env, STATE_ROOT: source, DIGEST_ROOT: join(frontend, 'public', 'digest')
	} });
	expect(output).toContain(`file-missing selected-articles state/compact/${folder}/daily/2026/10/20.parquet:`);
	expect(output).not.toContain('file-missing feed-ingest-plan ');
	const retained = ['compact', 'feed-ingest-plan', 'selected-articles', 'daily', '2026', '10', '19.parquet'];
	expect(readFileSync(join(frontend, 'static', 'state', ...retained))).toEqual(readFileSync(join(source, ...retained)));
	// No run has committed a hot list, so an empty one stands in and the home page's request finds a file.
	expect(readFileSync(join(frontend, 'static', 'topics', 'hot-stories.json'), 'utf8')).toBe('{}');
});

test('THE ORACLE: committed publication copies real council records and the query door reads their outcomes', async () => {
	test.setTimeout(300_000);
	const source = test.info().outputPath('council-source');
	const published = test.info().outputPath('council-site');
	execFileSync('bun', ['-e', [
		"import { join } from 'node:path';",
		"import { filePublishedRows } from './scripts/canary-day/file-published-rows';",
		"import { packCanaryLedgers } from './scripts/canary-day/run-canary-programs';",
		"const state = join(process.argv[1], 'state');",
		'filePublishedRows(state);',
		'packCanaryLedgers(state);'
	].join('\n'), source], { encoding: 'utf8' });
	const names = publishedLedgers();
	expect(names).toContain('council-run-records');
	const copy = ledgerCopy(join(source, 'state'), names);
	expect(copy.refused).toEqual([]);
	expect(copy.missing).toEqual([]);
	expect(copy.files.filter((file) => file.startsWith('compact/council-run-records/'))).toEqual([
		'compact/council-run-records/daily/2026/08/20.parquet',
		'compact/council-run-records/index/daily.json',
		'compact/council-run-records/index/monthly.json',
		'compact/council-run-records/index/yearly.json'
	]);
	for (const file of copy.files) {
		const target = join(published, ...file.split('/'));
		mkdirSync(dirname(target), { recursive: true });
		const index = copy.indexes[file];
		if (index === undefined) copyFileSync(join(source, 'state', ...file.split('/')), target);
		else writeFileSync(target, index);
	}
	const query = {
		ledger: 'council-run-records' as const,
		from: '2026-08-20', to: '2026-08-20',
		columns: ['outcome', 'fault', 'started_at']
	};
	const answer = await sliceFromDisk(published, query.ledger, query);
	expect(answer.state).toBe('ok');
	expect(answer.rows).toEqual(expect.arrayContaining([
		{ outcome: 'completed', fault: null, started_at: '2026-08-20T22:04:11Z' },
		{ outcome: 'failed', fault: 'raised', started_at: '2026-08-20T22:04:11Z' }
	]));
	expect(answer.rows).toHaveLength(2);
	const quiet = await sliceFromDisk(published, query.ledger, { ...query, from: '2026-08-21', to: '2026-08-21' });
	expect(quiet.state).toBe('quiet');
	const missing = await sliceFromDisk(test.info().outputPath('not-packed'), query.ledger, query);
	expect(missing.state).toBe('missing');
});

test('a whole ledger publishes its three indexes and the files they name, and nothing else', () => {
	const copy = ledgerCopy(aStateTree(aWholeLedger('summary-quality-evals')), ['summary-quality-evals']);
	expect(copy.files).toEqual([
		'compact/summary-quality-evals/daily/2026/09/01.parquet',
		'compact/summary-quality-evals/daily/2026/09/02.parquet',
		'compact/summary-quality-evals/index/daily.json',
		'compact/summary-quality-evals/index/monthly.json',
		'compact/summary-quality-evals/index/yearly.json',
		'compact/summary-quality-evals/monthly/2026/08.parquet'
	]);
	expect(Object.keys(copy.indexes).sort()).toEqual([
		'compact/summary-quality-evals/index/daily.json',
		'compact/summary-quality-evals/index/monthly.json',
		'compact/summary-quality-evals/index/yearly.json'
	]);
	expect(copy).toMatchObject({
		files: [
			'compact/summary-quality-evals/daily/2026/09/01.parquet',
			'compact/summary-quality-evals/daily/2026/09/02.parquet',
			'compact/summary-quality-evals/index/daily.json',
			'compact/summary-quality-evals/index/monthly.json',
			'compact/summary-quality-evals/index/yearly.json',
			'compact/summary-quality-evals/monthly/2026/08.parquet'
		],
		refused: [],
		missing: []
	});
});

test('the copy is capped from the newest packed day and trims each index to the copied files', () => {
	const tree = {
		'compact/item-health/index/daily.json': anIndex('item-health', 'daily', [
			'2026-05-31',
			'2026-06-02',
			'2026-08-30'
		]),
		'compact/item-health/index/monthly.json': anIndex('item-health', 'monthly', ['2026-05', '2026-06']),
		'compact/item-health/index/yearly.json': anIndex('item-health', 'yearly', ['2025']),
		'compact/item-health/daily/2026/05/31.parquet': 'PAR1',
		'compact/item-health/daily/2026/06/02.parquet': 'PAR1',
		'compact/item-health/daily/2026/08/30.parquet': 'PAR1',
		'compact/item-health/monthly/2026/05.parquet': 'PAR1',
		'compact/item-health/monthly/2026/06.parquet': 'PAR1',
		'compact/item-health/yearly/2025/2025.parquet': 'PAR1'
	};
	const copy = ledgerCopy(aStateTree(tree), ['item-health']);
	expect(copy.files).toEqual([
		'compact/item-health/daily/2026/06/02.parquet',
		'compact/item-health/daily/2026/08/30.parquet',
		'compact/item-health/index/daily.json',
		'compact/item-health/index/monthly.json',
		'compact/item-health/index/yearly.json',
		'compact/item-health/monthly/2026/06.parquet'
	]);
	expect(coversIn(copy.indexes['compact/item-health/index/daily.json'])).toEqual([
		'2026-06-02',
		'2026-08-30'
	]);
	expect(coversIn(copy.indexes['compact/item-health/index/monthly.json'])).toEqual([
		'2026-06'
	]);
	expect(JSON.parse(copy.indexes['compact/item-health/index/yearly.json']).entries).toEqual([]);
});

/** A daily index naming every UTC day from `first` to `last`, each a day that held no row. */
function quietDays(ledger: string, first: string, last: string): string {
	return `${JSON.stringify(compactIndex(ledger, 'daily', daysBetween(first, last).map(empty)), null, 2)}\n`;
}

test('a 90-day copy keeps entries overlapping 18 Mar to 15 Jun 2030', () => {
	// Each root is a ledger whose newest day is 15 Jun 2030. Every expected value is written out.
	expect(siteKeepsFrom('2030-06-15', 90)).toBe('2030-03-18');
	const roots = [
		{ name: 'began-120-days-before', months: [], days: ['2030-02-15', '2030-06-15'], keptMonths: [], keptDays: ['2030-03-18', '2030-06-15', 90] },
		{ name: 'began-30-days-before', months: [], days: ['2030-05-16', '2030-06-15'], keptMonths: [], keptDays: ['2030-05-16', '2030-06-15', 31] },
		{ name: 'closed-months', months: ['2030-02', '2030-03'], days: ['2030-04-01', '2030-06-15'], keptMonths: ['2030-03'], keptDays: ['2030-04-01', '2030-06-15', 76] },
		{ name: 'began-on-the-first-kept-day', months: [], days: ['2030-03-18', '2030-06-15'], keptMonths: [], keptDays: ['2030-03-18', '2030-06-15', 90] }
	] as const;
	for (const root of roots) {
		const tree: Record<string, string> = {
			'compact/item-health/index/daily.json': quietDays('item-health', root.days[0], root.days[1]),
			'compact/item-health/index/monthly.json': anIndex('item-health', 'monthly', [...root.months]),
			'compact/item-health/index/yearly.json': anIndex('item-health', 'yearly', [])
		};
		for (const month of root.months) tree[`compact/item-health/monthly/${month.replace('-', '/')}.parquet`] = 'PAR1';
		const copy = ledgerCopy(aStateTree(tree, root.name), ['item-health'], 'state', 90);
		expect(copy.refused, root.name).toEqual([]);
		expect(copy.missing, root.name).toEqual([]);
		const days = coversIn(copy.indexes['compact/item-health/index/daily.json']);
		expect([days[0], days.at(-1), days.length], root.name).toEqual(root.keptDays);
		expect(coversIn(copy.indexes['compact/item-health/index/monthly.json']), root.name).toEqual(root.keptMonths);

	}
});

type Period = 'daily' | 'monthly' | 'yearly';

/** One index entry with every field the compaction writes. */
interface Entry {
	bytes: number;
	covers: string;
	lost_days: string[];
	rows: number;
	set_aside: number;
	state: 'packed' | 'empty' | 'lost';
}

function packed(covers: string, rows: number, more: Partial<Entry> = {}): Entry {
	return { bytes: 4, covers, lost_days: [], rows, set_aside: 0, state: 'packed', ...more };
}

function empty(covers: string): Entry {
	return { bytes: 0, covers, lost_days: [], rows: 0, set_aside: 0, state: 'empty' };
}

function lost(covers: string): Entry {
	return { bytes: 0, covers, lost_days: [], rows: 0, set_aside: 0, state: 'lost' };
}

/** An `empty` daily entry for every UTC day from `first` to `last`. */
function quiet(first: string, last: string): Entry[] {
	return daysBetween(first, last).map((covers) => empty(covers));
}

/** The file one entry names, under `compact/<ledger>/`. */
function fileOf(period: Period, covers: string): string {
	if (period === 'daily') return `daily/${covers.replaceAll('-', '/')}.parquet`;
	if (period === 'monthly') return `monthly/${covers.replace('-', '/')}.parquet`;
	return `yearly/${covers}/${covers}.parquet`;
}

/** A ledger whose three indexes hold exactly these entries, with a file for each packed one. */
function aLedgerHolding(ledger: string, indexes: Record<Period, Entry[]>): Record<string, string> {
	const tree: Record<string, string> = {};
	for (const period of ['daily', 'monthly', 'yearly'] as const) {
		const entries = indexes[period];
		tree[`compact/${ledger}/index/${period}.json`] =
			`${JSON.stringify(compactIndex(ledger, period, entries), null, 2)}\n`;
		for (const entry of entries) {
			if (entry.state === 'packed') tree[`compact/${ledger}/${fileOf(period, entry.covers)}`] = 'PAR1';
		}
	}
	return tree;
}

const INDEXES = [
	'compact/item-health/index/daily.json',
	'compact/item-health/index/monthly.json',
	'compact/item-health/index/yearly.json'
];

/**
 * Each stage of a ledger's life as the compaction leaves its indexes, copied with a 90-day
 * window. Every case writes out what the copy keeps and stages, the oldest day the site's
 * indexes then name, and what the shared trim rule says for that day. The rule's input is
 * written out too, so the copy and the rule are never checked against each other. A ledger
 * with no compact folder, and one trimmed for its age, have cases of their own in this file.
 */
interface Stage {
	stage: string;
	indexes: Record<Period, Entry[]>;
	kept: Record<Period, Entry[]>;
	/** Every compact data file staged; the three indexes always are. */
	staged: string[];
}

const STAGES: Stage[] = [
	{
		// A packed month with 0 rows is a file written before a quiet period got no file. It
		// is copied, so every entry the site's index names resolves.
		stage: 'a ledger that has never held a row',
		indexes: { daily: quiet('2026-10-01', '2026-10-15'), monthly: [packed('2026-09', 0)], yearly: [] },
		kept: { daily: quiet('2026-10-01', '2026-10-15'), monthly: [packed('2026-09', 0)], yearly: [] },
		staged: ['compact/item-health/monthly/2026/09.parquet'],

	},
	{
		// It began on 12 Aug 2026. Its month entry covers August from the 1st.
		stage: 'a ledger that began mid-month, once that month closed',
		indexes: { daily: quiet('2026-09-01', '2026-10-01'), monthly: [packed('2026-08', 3)], yearly: [] },
		kept: { daily: quiet('2026-09-01', '2026-10-01'), monthly: [packed('2026-08', 3)], yearly: [] },
		staged: ['compact/item-health/monthly/2026/08.parquet'],

	},
	{
		// It began on 12 Aug 2026, so nothing was dropped. Its year entry covers 2026 from
		// 1 January, which is on or before the first kept day, 6 Dec 2026, so the rule says
		// yes: one archive read that finds nothing.
		stage: 'a ledger whose first year packed, though it began in August',
		indexes: { daily: quiet('2027-02-01', '2027-03-05'), monthly: [empty('2027-01')], yearly: [packed('2026', 4)] },
		kept: { daily: quiet('2027-02-01', '2027-03-05'), monthly: [empty('2027-01')], yearly: [packed('2026', 4)] },
		staged: ['compact/item-health/yearly/2026/2026.parquet'],

	},
	{
		stage: 'a ledger whose writer paused and resumed',
		indexes: {
			daily: [packed('2026-09-01', 1), packed('2026-09-02', 1), packed('2026-09-03', 1), ...quiet('2026-09-04', '2026-09-08'), packed('2026-09-09', 1), packed('2026-09-10', 1)],
			monthly: [],
			yearly: []
		},
		kept: {
			daily: [packed('2026-09-01', 1), packed('2026-09-02', 1), packed('2026-09-03', 1), ...quiet('2026-09-04', '2026-09-08'), packed('2026-09-09', 1), packed('2026-09-10', 1)],
			monthly: [],
			yearly: []
		},
		staged: [
			'compact/item-health/daily/2026/09/01.parquet',
			'compact/item-health/daily/2026/09/02.parquet',
			'compact/item-health/daily/2026/09/03.parquet',
			'compact/item-health/daily/2026/09/09.parquet',
			'compact/item-health/daily/2026/09/10.parquet'
		],

	},
	{
		// Its writer stopped on 5 Aug 2026 and its quiet days went on to 10 Jan 2027. The copy
		// counts back from that quiet day, so August, which holds every row, and September end
		// before the first kept day, 13 Oct 2026: the site holds no row of it, and the rule
		// says the archive may.
		stage: 'a ledger whose writer stopped before the window began',
		indexes: {
			daily: quiet('2026-12-01', '2027-01-10'),
			monthly: [packed('2026-08', 4), empty('2026-09'), empty('2026-10'), empty('2026-11')],
			yearly: []
		},
		kept: { daily: quiet('2026-12-01', '2027-01-10'), monthly: [empty('2026-10'), empty('2026-11')], yearly: [] },
		staged: [],

	},
	{
		// Packing stopped after 2 Sep 2026 while the writer went on. The copy keeps
		// only the compact files the indexes name.
		stage: 'a ledger whose packing paused while its writer went on',
		indexes: { daily: [packed('2026-09-01', 1), packed('2026-09-02', 1)], monthly: [], yearly: [] },
		kept: { daily: [packed('2026-09-01', 1), packed('2026-09-02', 1)], monthly: [], yearly: [] },
		staged: [
			'compact/item-health/daily/2026/09/01.parquet',
			'compact/item-health/daily/2026/09/02.parquet'
		],

	},
	{
		// A lost day and a month's lost days and set-aside count stay on their entries, and a
		// lost day names no file.
		stage: 'a ledger that lost days and set files aside',
		indexes: {
			daily: [packed('2026-10-01', 1), lost('2026-10-02'), packed('2026-10-03', 1)],
			monthly: [packed('2026-09', 5, { lost_days: ['2026-09-07'], set_aside: 2 })],
			yearly: []
		},
		kept: {
			daily: [packed('2026-10-01', 1), lost('2026-10-02'), packed('2026-10-03', 1)],
			monthly: [packed('2026-09', 5, { lost_days: ['2026-09-07'], set_aside: 2 })],
			yearly: []
		},
		staged: [
			'compact/item-health/daily/2026/10/01.parquet',
			'compact/item-health/daily/2026/10/03.parquet',
			'compact/item-health/monthly/2026/09.parquet'
		],

	}
];

for (const each of STAGES) {
	test(`${each.stage}: the copy keeps what its indexes record`, () => {
		const tree = aLedgerHolding('item-health', each.indexes);
		const copy = ledgerCopy(aStateTree(tree), ['item-health'], 'state', 90);
		expect(copy.refused).toEqual([]);
		expect(copy.missing).toEqual([]);
		expect(copy.logs).toEqual([]);
		expect(copy.files).toEqual([...INDEXES, ...each.staged].sort());
		expect(copy.files.some((file) => file.startsWith('raw/'))).toBe(false);
		for (const period of ['daily', 'monthly', 'yearly'] as const) {
			const index = JSON.parse(copy.indexes[`compact/item-health/index/${period}.json`]);
			expect(compactPeriods(index), period).toEqual(each.kept[period]);
		}

	});
}

test('an empty daily index anchors on the newest month and copies that month file', () => {
	const tree = {
		'compact/item-health/index/daily.json': anIndex('item-health', 'daily', []),
		'compact/item-health/index/monthly.json': anIndex('item-health', 'monthly', ['2026-06']),
		'compact/item-health/index/yearly.json': anIndex('item-health', 'yearly', ['2025']),
		'compact/item-health/monthly/2026/06.parquet': 'PAR1',
		'compact/item-health/yearly/2025/2025.parquet': 'PAR1'
	};
	const copy = ledgerCopy(aStateTree(tree), ['item-health']);
	expect(copy.refused).toEqual([]);
	expect(copy.files).toEqual([
		'compact/item-health/index/daily.json',
		'compact/item-health/index/monthly.json',
		'compact/item-health/index/yearly.json',
		'compact/item-health/monthly/2026/06.parquet'
	]);
	expect(coversIn(copy.indexes['compact/item-health/index/daily.json'])).toEqual([]);
	expect(coversIn(copy.indexes['compact/item-health/index/monthly.json'])).toEqual(['2026-06']);
	expect(coversIn(copy.indexes['compact/item-health/index/yearly.json'])).toEqual([]);
});

test('a ledger with three empty indexes stages the indexes and no data', () => {
	const tree = {
		'compact/item-health/index/daily.json': anIndex('item-health', 'daily', []),
		'compact/item-health/index/monthly.json': anIndex('item-health', 'monthly', []),
		'compact/item-health/index/yearly.json': anIndex('item-health', 'yearly', [])
	};
	const copy = ledgerCopy(aStateTree(tree), ['item-health']);
	expect(copy.refused).toEqual([]);
	expect(copy.missing).toEqual([]);
	expect(copy.files).toEqual([
		'compact/item-health/index/daily.json',
		'compact/item-health/index/monthly.json',
		'compact/item-health/index/yearly.json'
	]);
});

for (const period of ['daily', 'monthly', 'yearly']) {
	test(`a ledger missing its ${period} index stops the build, naming the ledger and the file`, () => {
		const tree = aWholeLedger('summary-quality-evals');
		delete tree[`compact/summary-quality-evals/index/${period}.json`];
		const copy = ledgerCopy(aStateTree(tree), ['summary-quality-evals']);
		expect(copy.refused).toEqual([
			`summary-quality-evals: state/compact/summary-quality-evals/index/${period}.json is missing`
		]);
	});
}

test('a consented ledger with no compact folder stages nothing and names the unavailable ledger', () => {
	// item-health has raw records but has not been packed yet.
	const tree = aWholeLedger('summary-quality-evals');
	tree['raw/item-health/2026/09/02/01a0fbc4-1707-8428-b765-119571d6249f.parquet'] = 'PAR1';
	const copy = ledgerCopy(aStateTree(tree), ['item-health', 'summary-quality-evals']);
	expect(copy.refused).toEqual([]);
	expect(copy.missing).toEqual([]);
	expect(copy.logs).toEqual([
		'published ledgers: state/compact/item-health/ is not there, so item-health is not packed yet and the site ' +
			'holds none of its files. If it was packed before, restore that folder from git history.'
	]);
	expect(copy.files).toEqual([
		'compact/summary-quality-evals/daily/2026/09/01.parquet',
		'compact/summary-quality-evals/daily/2026/09/02.parquet',
		'compact/summary-quality-evals/index/daily.json',
		'compact/summary-quality-evals/index/monthly.json',
		'compact/summary-quality-evals/index/yearly.json',
		'compact/summary-quality-evals/monthly/2026/08.parquet'
	]);
	expect(Object.keys(copy.indexes).sort()).toEqual([
		'compact/summary-quality-evals/index/daily.json',
		'compact/summary-quality-evals/index/monthly.json',
		'compact/summary-quality-evals/index/yearly.json'
	]);
});

test('a ledger with only its daily index still stops the build, once for each index it lacks', () => {
	const copy = ledgerCopy(
		aStateTree({
			'compact/item-health/index/daily.json': anIndex('item-health', 'daily', ['2026-09-01']),
			'compact/item-health/daily/2026/09/01.parquet': 'PAR1'
		}),
		['item-health']
	);
	expect(copy.refused).toEqual([
		'item-health: state/compact/item-health/index/monthly.json is missing',
		'item-health: state/compact/item-health/index/yearly.json is missing'
	]);
	expect(copy.logs).toEqual([]);
	expect(copy.files).toEqual([]);
});

test('a file an index names and the tree lacks is reported, and the rest still ships', () => {
	const tree = aWholeLedger('host-fingerprint');
	delete tree['compact/host-fingerprint/daily/2026/09/02.parquet'];
	const copy = ledgerCopy(aStateTree(tree), ['host-fingerprint']);
	expect(copy.refused).toEqual([]);
	expect(copy.missing).toEqual(['compact/host-fingerprint/daily/2026/09/02.parquet']);
	expect(copy.files).toContain('compact/host-fingerprint/daily/2026/09/01.parquet');
	expect(copy.files).not.toContain('compact/host-fingerprint/daily/2026/09/02.parquet');
});

test('an empty or a lost day stays in its index and names no file, so none is copied or missing', () => {
	const tree = aWholeLedger('host-fingerprint');
	const entries = [
		{ bytes: 4, covers: '2026-09-01', rows: 1 },
		empty('2026-09-02'),
		lost('2026-09-03')
	];
	tree['compact/host-fingerprint/index/daily.json'] = `${JSON.stringify(
		compactIndex('host-fingerprint', 'daily', entries),
		null,
		2
	)}\n`;
	delete tree['compact/host-fingerprint/daily/2026/09/02.parquet'];
	delete tree['compact/host-fingerprint/daily/2026/09/03.parquet'];
	const copy = ledgerCopy(aStateTree(tree), ['host-fingerprint']);
	expect(copy.refused).toEqual([]);
	expect(copy.missing).toEqual([]);
	expect(copy.files.filter((file) => file.startsWith('compact/host-fingerprint/daily/'))).toEqual([
		'compact/host-fingerprint/daily/2026/09/01.parquet'
	]);
	expect(coversIn(copy.indexes['compact/host-fingerprint/index/daily.json'])).toEqual([
		'2026-09-01',
		'2026-09-02',
		'2026-09-03'
	]);
});

test('split coverage anchors the copy window and is trimmed without adding files', () => {
	const tree = aWholeLedger('host-fingerprint');
	const index = 'compact/host-fingerprint/index/daily.json';
	const coverage = [
		{ covers: '2026-09-03', state: 'lost', set_aside: 1 },
		{ covers: '2026-09-04', state: 'empty' },
		{ covers: '2026-09-05', state: 'lost' }
	];
	tree[index] = JSON.stringify({
		version: COMPACT_INDEX_STAMP, ledger: 'host-fingerprint', period: 'daily',
		entries: [{ covers: '2026-09-01', rows: 1, bytes: 4 }], coverage
	});
	const copy = ledgerCopy(aStateTree(tree), ['host-fingerprint'], 'state', 2);
	expect(copy.refused).toEqual([]);
	expect(copy.missing).toEqual([]);
	expect(copy.files).toEqual([
		index, 'compact/host-fingerprint/index/monthly.json', 'compact/host-fingerprint/index/yearly.json'
	]);
	expect(JSON.parse(copy.indexes[index])).toMatchObject({
		version: COMPACT_INDEX_STAMP, entries: [], coverage: coverage.slice(1)
	});
});

test('an index that is not this ledger\'s, or names a path rather than a day, stops the build', () => {
	const tree = aWholeLedger('summary-quality-evals');
	tree['compact/summary-quality-evals/index/daily.json'] = anIndex('item-health', 'daily', ['2026-09-01']);
	tree['compact/summary-quality-evals/index/monthly.json'] = anIndex('summary-quality-evals', 'monthly', ['../../../escape']);
	tree['compact/summary-quality-evals/index/yearly.json'] = anIndex('summary-quality-evals', 'yearly', ['../../escape']);
	const copy = ledgerCopy(aStateTree(tree), ['summary-quality-evals']);
	expect(copy.refused).toEqual([
		'summary-quality-evals: state/compact/summary-quality-evals/index/daily.json it names the ledger "item-health"',
		'summary-quality-evals: state/compact/summary-quality-evals/index/monthly.json entry 0 covers "../../../escape", which is not a monthly period',
		'summary-quality-evals: state/compact/summary-quality-evals/index/yearly.json entry 0 covers "../../escape", which is not a yearly period'
	]);
	expect(copy.files).toEqual([]);
});

test('a state root that is not there stops the build when a ledger is published, and only then', () => {
	const gone = join(test.info().outputPath('nowhere'), 'state');
	expect(ledgerCopy(gone, ['summary-quality-evals']).refused).toEqual([
	'the state root state/ is not there, and explorer consent names summary-quality-evals'
	]);
	expect(ledgerCopy(gone, [])).toEqual({ files: [], indexes: {}, refused: [], missing: [], logs: [] });
});

test('a refusal names the state root the way the build was told to, never by its absolute path', () => {
	// The canary build reads its own tree, and a line saying `state/` would send
	// whoever reads it to the real one.
	const tree = aWholeLedger('summary-quality-evals');
	delete tree['compact/summary-quality-evals/index/monthly.json'];
	expect(ledgerCopy(aStateTree(tree), ['summary-quality-evals'], 'backend/var/canary/state').refused).toEqual([
		'summary-quality-evals: backend/var/canary/state/compact/summary-quality-evals/index/monthly.json is missing'
	]);
	const gone = join(test.info().outputPath('nowhere'), 'state');
	expect(ledgerCopy(gone, ['summary-quality-evals'], 'backend/var/canary/state').refused).toEqual([
		'the state root backend/var/canary/state/ is not there, and explorer consent names summary-quality-evals'
	]);
});

test('publication reads consent only from the supplied validated registry', () => {
	const registry = test.info().outputPath('ledgers.json');
	const payload = JSON.parse(readFileSync(new URL('../../config/ledgers.json', import.meta.url), 'utf8'));
	for (const family of payload.families) {
		for (const entry of family.ledgers) {
			entry.publish_to_data_explorer = entry.name === 'selected-articles';
		}
	}
	writeFileSync(registry, JSON.stringify(payload));
	expect(publishedLedgers(registry)).toEqual(['selected-articles']);
	const nested = 'feed-ingest-plan/selected-articles';
	const tree = Object.fromEntries(Object.entries(aWholeLedger('selected-articles')).map(
		([name, text]) => [name.replace('compact/selected-articles/', `compact/${nested}/`), text]
	));
	const copy = ledgerCopy(aStateTree(tree), ['selected-articles'], 'state', 365, registry);
	expect(copy.files).toContain(`compact/${nested}/daily/2026/09/01.parquet`);
	for (const family of payload.families) {
		for (const entry of family.ledgers) entry.publish_to_data_explorer = false;
	}
	writeFileSync(registry, JSON.stringify(payload));
	expect(publishedLedgers(registry)).toEqual([]);
});
