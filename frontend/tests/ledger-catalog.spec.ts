/** Prove registry validation and consent on the named config and bounded mutations. */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { trialLedgerSources } from '../scripts/trial-ledger-sources';
import { withTrialLedgers } from '../src/lib/console/explorer/registry';
import { configuredCatalog } from '../src/lib/data/configured-catalog';
import { compactBytes } from '../src/lib/data/fetched-bytes';
import { consentedSelection, parseLedgerCatalog } from '../src/lib/data/ledger-catalog';
import { COMPACT_INDEX_STAMP } from '../src/lib/data/compact-index';
import { pageKeeper } from '../src/lib/data/page-keeper';
import { setAsideSentence } from '../src/lib/console/recording';
import { dataPath, indexPath, ledgerFolder, readIndexFrom } from '../src/lib/data/slice-reader';

function registry() {
	return JSON.parse(readFileSync(new URL('../../config/ledgers.json', import.meta.url), 'utf8'));
}

test('the catalog preserves grouped ownership and normalizes each checked prefix once', () => {
	const payload = registry();
	const catalog = parseLedgerCatalog(payload);
	expect(catalog.families.map((family) => family.name)).toEqual(payload.families.map((family: { name: string }) => family.name));
	for (const family of payload.families) {
		for (const entry of family.ledgers) {
			expect(catalog.require(entry.name)).toEqual({
				name: entry.name, grain: entry.grain, prefix: entry.prefix.join('/'),
				publish_to_data_explorer: entry.publish_to_data_explorer
			});
		}
	}
	expect(catalog.get('unregistered-ledger')).toBeUndefined();
	expect(() => catalog.require('unregistered-ledger')).toThrow(/does not register/);
	expect(Object.isFrozen(catalog)).toBe(true);
	expect(Object.isFrozen(catalog.entries)).toBe(true);
	expect(Object.isFrozen(catalog.families[0].ledgers)).toBe(true);
	expect(Object.isFrozen(catalog.entries[0])).toBe(true);
	const first = payload.families[0].ledgers[0].name;
	const original = catalog.require(first).prefix;
	payload.families[0].ledgers[0].prefix[0] = 'changed-after-parsing';
	expect(catalog.require(first).prefix).toBe(original);
});

test('native Node and browser-compatible imports validate the same committed catalog', () => {
	const output = execFileSync(process.execPath, ['--input-type=module', '-e',
		"import { configuredCatalog as c } from './src/lib/data/configured-catalog.ts'; console.log(JSON.stringify(c.entries));"
	], { cwd: process.cwd(), encoding: 'utf8' });
	expect(JSON.parse(output)).toEqual(configuredCatalog.entries);
});

test('Task Performance is selectable through its consented standalone prefix', () => {
	expect(consentedSelection(configuredCatalog, ['task-performance'])).toEqual({ names: ['task-performance'], notice: null });
	expect(indexPath(configuredCatalog, 'task-performance', 'daily')).toBe('compact/task-performance/index/daily.json');
});

test('all and only production Parquet ledgers are offered to Explorer', () => {
	expect(configuredCatalog.entries.filter((entry) => entry.publish_to_data_explorer).map((entry) => entry.name))
		.toEqual(configuredCatalog.entries.filter((entry) => entry.grain === 'raw-and-compact').map((entry) => entry.name));
});

test('a configured trial table reads its own compact path and accepts only its stored ledger name', async () => {
	const catalog = withTrialLedgers(configuredCatalog, trialLedgerSources());
	const name = 'pipeline-tests-production-settings-summary-quality-evals';
	const expected = '/state/compact/pipeline-tests/production-settings/summary-quality-evals/index/daily.json';
	const requests: string[] = [];
	let indexed = 'summary-quality-evals';
	const keeper = pageKeeper(compactBytes('', async (url) => {
		requests.push(url);
		return Response.json({
			ledger: indexed, period: 'daily', version: COMPACT_INDEX_STAMP,
			entries: [], coverage: []
		});
	}), async () => { throw new Error('an index read cannot open DuckDB'); }, catalog);

	expect(consentedSelection(catalog, [name]).names).toEqual([name]);
	expect(await readIndexFrom(keeper, name, 'daily')).toMatchObject({ index: { ledger: 'summary-quality-evals' } });
	expect(requests).toEqual([expected]);
	expect(indexPath(catalog, 'summary-quality-evals', 'daily')).toBe('compact/summary-quality-evals/index/daily.json');
	indexed = 'visual-design-attempts';
	expect(await readIndexFrom(keeper.freshIndexes(), name, 'daily'))
		.toMatchObject({ refused: { reason: 'unreadable', detail: expect.stringContaining(indexed) } });
});

test('a trial table follows the current consent of its production ledger', () => {
	const payload = registry();
	const family = payload.families.find((one: { name: string }) => one.name === 'visual-design-attempts');
	family.ledgers[0].publish_to_data_explorer = false;
	const catalog = withTrialLedgers(parseLedgerCatalog(payload), trialLedgerSources());
	expect(consentedSelection(catalog, ['pipeline-tests-production-settings-visual-design-attempts']).names).toEqual([]);
});

test('a safe new runtime name resolves from the supplied catalog without a compiled name list', () => {
	const payload = registry();
	payload.families[0].ledgers.push({
		name: 'new-records', grain: 'raw-and-compact', prefix: ['feed-ingest-plan', 'new-records'],
		publish_to_data_explorer: false
	});
	const catalog = parseLedgerCatalog(payload);
	expect(catalog.require('new-records').prefix).toBe('feed-ingest-plan/new-records');
	expect(ledgerFolder(catalog, 'new-records')).toBe('feed-ingest-plan/new-records');
	expect(indexPath(catalog, 'new-records', 'daily')).toBe('compact/feed-ingest-plan/new-records/index/daily.json');
	expect(dataPath(catalog, 'new-records', 'daily', '2026-10-22')).toBe('compact/feed-ingest-plan/new-records/daily/2026/10/22.parquet');
	expect(() => ledgerFolder(configuredCatalog, 'new-records')).toThrow(/does not register/);
	expect(setAsideSentence('new-records', 'new-records', { '2026-10-22': 1 }, 'this answer', catalog))
		.toContain('state/raw/feed-ingest-plan/new-records/set-aside/');
});

test('every configured compact ledger keeps its registered path layout', () => {
	for (const entry of configuredCatalog.entries) {
		const folder = entry.prefix;
		expect(ledgerFolder(configuredCatalog, entry.name)).toBe(folder);
		expect(indexPath(configuredCatalog, entry.name, 'daily')).toBe(`compact/${folder}/index/daily.json`);
		expect(dataPath(configuredCatalog, entry.name, 'yearly', '2026')).toBe(`compact/${folder}/yearly/2026/2026.parquet`);
	}
});

const invalidConsent = [undefined, null, 0, 1, 'true', 'false', [], {}];
for (const value of invalidConsent) {
	test(`consent must be explicitly boolean, not ${JSON.stringify(value)}`, () => {
		const payload = registry();
		payload.families[0].ledgers[0].publish_to_data_explorer = value;
		expect(() => parseLedgerCatalog(payload)).toThrow(/publish_to_data_explorer.*boolean/);
	});
}

test('consent cannot enable a grain the compact reader cannot query', () => {
	const payload = registry();
	const entry = payload.families.flatMap((family: { ledgers: { name: string }[] }) => family.ledgers)
		.find((entry: { name: string }) => entry.name === 'day-metrics');
	entry.publish_to_data_explorer = true;
	expect(() => parseLedgerCatalog(payload)).toThrow(/not raw-and-compact/);
});

for (const prefix of [[], ['..'], ['.'], ['/absolute'], ['C:'], ['feed/dispatches'], ['feed\\dispatches'], [''], ['dispatches', 1], ['UPPER'], ['space here']]) {
	test(`unsafe prefix ${JSON.stringify(prefix)} is refused`, () => {
		const payload = registry();
		payload.families[0].ledgers[1].prefix = prefix;
		expect(() => parseLedgerCatalog(payload)).toThrow(/prefix/);
	});
}

test('duplicates, overlapping paths and family disagreements are refused before lookup', () => {
	const duplicateFamily = registry();
	duplicateFamily.families.push(duplicateFamily.families[0]);
	expect(() => parseLedgerCatalog(duplicateFamily)).toThrow(/duplicate family/);
	const duplicateLedger = registry();
	duplicateLedger.families[0].ledgers.push(duplicateLedger.families[0].ledgers[0]);
	expect(() => parseLedgerCatalog(duplicateLedger)).toThrow(/duplicate ledger/);
	const overlap = registry();
	overlap.families[0].ledgers[1].prefix = [
		...overlap.families[0].ledgers[0].prefix, overlap.families[0].ledgers[1].name
	];
	expect(() => parseLedgerCatalog(overlap)).toThrow(/overlapping prefixes/);
	const misplaced = registry();
	misplaced.families[0].ledgers[1].prefix = ['elsewhere', misplaced.families[0].ledgers[1].name];
	expect(() => parseLedgerCatalog(misplaced)).toThrow(/family/);
	const wrongEnd = registry();
	wrongEnd.families[0].ledgers[1].prefix = ['feed-ingest-plan', 'wrong-name'];
	expect(() => parseLedgerCatalog(wrongEnd)).toThrow(/must end/);
	const selfFamily = registry();
	selfFamily.families[1].ledgers[0].prefix = ['run-shards', 'deep', 'run-shards'];
	expect(() => parseLedgerCatalog(selfFamily)).toThrow(/preserve its family/);
});

test('required family metadata, real dates, vocabularies and grain fields are validated', () => {
	for (const fields of [
		{ lifecycle_status: 'unknown' }, { description: '' }, { description: 'two\nlines' },
		{ name: '../unsafe' }, { onboarded: '2026-02-29' }, { onboarded: '2026-13-01' },
		{ onboarded: '0000-01-01' }, { onboarded: undefined }, { ledgers: [] }, { extra: true }
	]) {
		const payload = registry();
		Object.assign(payload.families[0], fields);
		expect(() => parseLedgerCatalog(payload), JSON.stringify(fields)).toThrow();
	}
	for (const fields of [
		{ name: 'BAD' }, { grain: 'unknown' }, { grain: undefined }, { prefix: undefined },
		{ suffix: '.json' }, { extra: true }
	]) {
		const payload = registry();
		Object.assign(payload.families[0].ledgers[0], fields);
		expect(() => parseLedgerCatalog(payload), JSON.stringify(fields)).toThrow();
	}
});

test('paused and retired consent stays readable while disabled selections are removed with notice', () => {
	for (const status of ['paused', 'retired']) {
		const payload = registry();
		payload.families[0].lifecycle_status = status;
		const catalog = parseLedgerCatalog(payload);
		expect(consentedSelection(catalog, ['selected-articles'])).toEqual({ names: ['selected-articles'], notice: null });
		payload.families[0].ledgers.find((entry: { name: string }) => entry.name === 'selected-articles').publish_to_data_explorer = false;
		const refreshed = parseLedgerCatalog(payload);
		expect(consentedSelection(refreshed, ['selected-articles', 'host-fingerprint'])).toEqual({
			names: ['host-fingerprint'],
			notice: 'Removed ledgers not enabled for the Data explorer: selected-articles.'
		});
		expect(consentedSelection(refreshed, ['unregistered-ledger']).names).toEqual([]);
	}
});
