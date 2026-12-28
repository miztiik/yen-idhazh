/** Does every panel query read real columns of an enabled ledger, and is every stored column claimed once? */
import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { COUNCIL_OUTCOMES, COUNCIL_STEPS } from '../src/lib/console/council-runs';
import type { DeclaredPanelQuery } from '../src/lib/console/queries/declared-query';
import * as hardwareTabs from '../src/lib/console/queries/hardware-tabs';
import * as guardrails from '../src/lib/console/queries/guardrails';
import * as judgement from '../src/lib/console/queries/judgement';
import * as machine from '../src/lib/console/queries/machine';
import * as model from '../src/lib/console/queries/model';
import * as operations from '../src/lib/console/queries/operations';
import * as pipelines from '../src/lib/console/queries/pipelines';
import * as queueWait from '../src/lib/console/queries/queue-wait';
import * as shared from '../src/lib/console/queries/shared';
import * as voices from '../src/lib/console/queries/voices';
import type { PanelQuery } from '../src/lib/console/queries/window';
import { parseLedgerCatalog } from '../src/lib/data/ledger-catalog';
import {
	HOST_FINGERPRINT_COLUMN_READERS, UNREAD_HOST_FINGERPRINT_COLUMNS
} from '../../packages/common-contracts/src/host-fingerprint-column-readers';
import {
	ITEM_HEALTH_COLUMN_READERS, UNREAD_ITEM_HEALTH_COLUMNS
} from '../../packages/common-contracts/src/item-health-column-readers';
import { CouncilRunRecordSchema } from '../../packages/common-contracts/src/schemas/council-worker.schema';
import { HostFingerprintRowContract } from '../../packages/common-contracts/src/schemas/host-fingerprint.schema';
import { ItemHealthRowContract } from '../../packages/common-contracts/src/schemas/item-health-row.schema';
import { runShardsContract } from '../../packages/common-contracts/src/schemas/run-shards-row.schema';

// Module order decides ownership: the first module declaring a column is its reader.
const MODULES = {
	shared, pipelines, 'queue-wait': queueWait, model, machine, voices, judgement, guardrails, operations,
	'hardware-tabs': hardwareTabs
};

const declarations = Object.entries(MODULES).flatMap(([module, exported]) =>
	Object.entries(exported as Record<string, unknown>)
		.filter((entry): entry is [string, PanelQuery] =>
			typeof entry[1] === 'object' && entry[1] !== null && 'ledger' in entry[1])
		.map(([name, query]) => ({ module, name, query })));
// A re-exported query belongs to the module that declares it first.
const queries = declarations.filter(({ query }, at) => declarations.findIndex((each) => each.query === query) === at);

const columnsOf = (schema: unknown) =>
	Object.keys(z.toJSONSchema(schema as z.ZodType, { io: 'input' }).properties ?? {});

const ROWS = [
	{
		ledger: 'item-health', columns: columnsOf(ItemHealthRowContract.schema),
		readers: ITEM_HEALTH_COLUMN_READERS, unread: UNREAD_ITEM_HEALTH_COLUMNS,
		// Stored beside the row by the writer; not a measurement of the item.
		envelope: ['attempt']
	},
	{
		ledger: 'host-fingerprint', columns: columnsOf(HostFingerprintRowContract.schema),
		readers: HOST_FINGERPRINT_COLUMN_READERS, unread: UNREAD_HOST_FINGERPRINT_COLUMNS,
		envelope: ['attempt', 'unit_id', 'cores', 'threads', 'mhz_max', 'mhz_at_probe']
	}
] as const;

type Claims = Readonly<Record<string, readonly string[]>>;

function claimFaults(readers: Claims, unread: Claims, columns: readonly string[]): string[] {
	const claimed = [...Object.values(readers), ...Object.values(unread)].flat();
	return [
		...columns.filter((column) => !claimed.includes(column))
			.map((column) => `${column} names no reader and no unread question`),
		...claimed.filter((column, at) => claimed.indexOf(column) !== at).map((column) => `${column} is claimed twice`),
		...claimed.filter((column) => !columns.includes(column)).map((column) => `${column} is claimed but is not a column`)
	];
}

test('every stored item and host column names one reader or the question it would answer', () => {
	for (const { ledger, readers, unread, columns } of ROWS) {
		expect(claimFaults(readers, unread, columns), ledger).toEqual([]);
		const [dropped, ...kept] = columns;
		expect(claimFaults(readers, unread, [...kept, 'a_column_nobody_reads'])).toEqual([
			'a_column_nobody_reads names no reader and no unread question',
			`${dropped} is claimed but is not a column`
		]);
		for (const question of Object.keys(unread)) expect(question.split(' ').length, question).toBeGreaterThanOrEqual(5);
	}
});

test('every named reader exists and still names the columns it claims', () => {
	for (const { ledger, readers } of ROWS) {
		for (const [reader, columns] of Object.entries(readers as Claims)) {
			const file = new URL(`../../${reader}`, import.meta.url);
			expect(existsSync(file), reader).toBe(true);
			const module = /^frontend\/src\/lib\/console\/queries\/([\w-]+)\.ts$/.exec(reader)?.[1];
			// A query module reads what its queries declare; a comment or a helper is not a read.
			const names = module === undefined
				? new Set(readFileSync(file, 'utf8').match(/\w+/g))
				: new Set(queries.filter((each) => each.module === module && each.query.ledger === ledger)
					.flatMap(({ query }) => query.columns));
			expect(columns.filter((column) => !names.has(column)), reader).toEqual([]);
		}
	}
});

test('each item and host column is claimed by the first module whose query declares it', () => {
	for (const { ledger, readers, envelope } of ROWS) {
		const seen = new Set<string>(envelope);
		for (const { module, name, query } of queries.filter((each) => each.query.ledger === ledger)) {
			for (const column of query.columns.filter((each) => !seen.has(each))) {
				seen.add(column);
				const owners = Object.entries(readers as Claims).filter(([, claimed]) => claimed.includes(column));
				expect(owners.map(([reader]) => reader), `${name} ${column}`)
					.toEqual([`frontend/src/lib/console/queries/${module}.ts`]);
			}
		}
	}
});

test('every panel query keeps its export name and reads distinct, claimed columns of an explorer ledger', () => {
	const catalog = parseLedgerCatalog(
		JSON.parse(readFileSync(new URL('../../config/ledgers.json', import.meta.url), 'utf8')));
	for (const { name, query } of declarations) expect(query.name).toBe(name);
	for (const { name, query } of queries) {
		expect(catalog.get(query.ledger)?.publish_to_data_explorer, `${name} ${query.ledger}`).toBe(true);
		expect(query.columns.length, name).toBeGreaterThan(0);
		expect(new Set(query.columns).size, name).toBe(query.columns.length);
		const row = ROWS.find((each) => each.ledger === query.ledger);
		if (row === undefined) continue;
		const unread = Object.values(row.unread as Claims).flat().filter((column) => query.columns.includes(column));
		expect(unread, name).toEqual([]);
		// Ownership counts declared columns only, so a filter on one of these rows must be declared.
		for (const { column } of query.where ?? []) expect(query.columns, name).toContain(column);
	}
});

test('only the declared queries read all history, one day, or fetch failures alone', () => {
	const spanning = (span: PanelQuery['span']) =>
		queries.filter((each) => each.query.span === span).map((each) => each.name).sort();
	expect(spanning('widest')).toEqual(['platformMixQuery', 'runShardsQuery', 'servingSpeedQuery', 'treeTrialsQuery']);
	expect(spanning('newest-day')).toEqual(['runTimelineQuery', 'slowestArticlesQuery', 'whyChosenQuery']);
	expect(voices.feedsFailedQuery.where).toEqual([{ column: 'stage', op: '=', value: 'fetch' }]);
});

test('the run-shards count reads every business column of its row', () => {
	const business = Object.keys(runShardsContract.schema.shape)
		.filter((column) => !['version', 'written_at_ms', 'file_id'].includes(column));
	expect([...machine.runShardsQuery.columns].sort()).toEqual(business.sort());
});

test('console council reports speak the vocabulary the record contract accepts', () => {
	expect([...COUNCIL_STEPS]).toEqual(CouncilRunRecordSchema.shape.evaluation_step.options);
	const [prepared, failed] = CouncilRunRecordSchema.shape.outcome.options;
	expect([...COUNCIL_OUTCOMES].sort()).toEqual([...prepared.options, failed.value].sort());
});

// svelte-check in CI fails if any of these misspellings starts to type-check.
export const REFUSED_BY_THE_TYPE: readonly DeclaredPanelQuery[] = [
	// @ts-expect-error summray_ms is not an item-health column
	{ name: 'misspelledColumn', ledger: 'item-health', columns: ['summray_ms'], span: 'window' },
	// @ts-expect-error summary_word_count is the old name of summary_words
	{ name: 'renamedColumn', ledger: 'summary-quality-evals', columns: ['summary_word_count'], span: 'window' },
	// @ts-expect-error scores is not a ledger a panel reads
	{ name: 'unknownLedger', ledger: 'scores', columns: ['date'], span: 'window' }
];
