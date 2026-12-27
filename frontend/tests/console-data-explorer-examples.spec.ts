import { expect, test } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkStatement } from '../src/lib/data/statement';
import { consoleConfig, engineExtensionRepository, explorerConfig } from '../src/lib/server/config';
import { parseLedgerCatalog, offersExample } from '../src/lib/data/ledger-catalog';
import { nodeEngine } from '../src/lib/data/engine';

/**
 * Can every configured Data explorer example be run as written?
 *
 * Each example in `console.explorer_examples` is held to what the page checks before it runs a
 * question: one read-only statement inside the character limit, ledgers the registry
 * `config/ledgers.json` lists, and a span that is one of `console.window_presets`. Each statement
 * also binds against empty tables holding the columns its ledgers publish. Whether an example
 * finds rows is a fact about the data on a given day, so no test here asks it.
 */

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Every ledger the registry lists, read from the one config file that lists them. */
function registered(): Set<string> {
	const registry = JSON.parse(readFileSync(path.join(repo, 'config', 'ledgers.json'), 'utf8')) as { families: { ledgers: { name: string }[] }[] };
	return new Set(registry.families.flatMap((family) => family.ledgers.map((ledger) => ledger.name)));
}

type PublishedType = { kind: 'scalar' | 'list' | 'struct'; scalar?: string; itemType?: PublishedType; fields?: PublishedField[] };
type PublishedField = { name: string; type: PublishedType };

const SCALARS: Record<string, string> = {
	int64: 'BIGINT', float64: 'DOUBLE', bool: 'BOOLEAN', string: 'VARCHAR', 'list<string>': 'VARCHAR[]'
};

function columnType(type: PublishedType): string {
	if (type.kind === 'scalar') return SCALARS[type.scalar!]!;
	if (type.kind === 'list') return `${columnType(type.itemType!)}[]`;
	return `STRUCT(${type.fields!.map((field) => `"${field.name}" ${columnType(field.type)}`).join(', ')})`;
}

/** The columns each ledger publishes, asked of the producer that declares them, in a process of its own. */
function publishedColumns(ledgers: string[]): Record<string, PublishedField[]> {
	const script = `import { publishedContractForLedger } from './src/published-ledger-contracts';
		const names = JSON.parse(await Bun.stdin.text());
		console.log(JSON.stringify(Object.fromEntries(names.map((name) => {
			const contract = publishedContractForLedger(name);
			if (!contract) throw new Error('no published contract for ' + name);
			return [name, contract.fields];
		}))));`;
	const run = spawnSync('bun', ['--no-install', '-e', script], {
		cwd: path.join(repo, 'tools', 'check-publication'), input: JSON.stringify(ledgers), encoding: 'utf8'
	});
	if (run.status !== 0) throw new Error(run.stderr || String(run.error));
	return JSON.parse(run.stdout);
}

test('every configured example is one read-only statement the page will run', () => {
	const explorer = explorerConfig();
	expect(explorer.examples.length, 'no example is configured, so this proves nothing').toBeGreaterThan(0);
	for (const example of explorer.examples) {
		expect(checkStatement(example.sql, explorer.query_max_chars).refusal, `${example.id} is refused`).toBeNull();
	}
});

test('every configured example names only registered ledgers and uses a configured preset', () => {
	const ledgers = registered();
	const presets = consoleConfig().window_presets;
	for (const example of explorerConfig().examples) {
		expect(example.ledgers.length, `${example.id} names no ledger`).toBeGreaterThan(0);
		expect(example.ledgers.filter((ledger) => !ledgers.has(ledger)), `${example.id} names a ledger the registry does not list`).toEqual([]);
		expect(presets, `${example.id} asks for ${example.days} days, which is not a preset`).toContain(example.days);
	}
});

test('every configured example binds against the columns its ledgers publish', async () => {
	const examples = explorerConfig().examples;
	const columns = publishedColumns([...new Set(examples.flatMap((example) => example.ledgers))]);
	const resolver = createRequire(import.meta.url);
	const engine = await nodeEngine((specifier) => resolver.resolve(specifier), engineExtensionRepository());
	const refused: string[] = [];
	for (const example of examples) {
		for (const ledger of example.ledgers) {
			const declared = columns[ledger]!.map((field) => `"${field.name}" ${columnType(field.type)}`);
			await engine.rows(`CREATE TABLE "${ledger}" (${declared.join(', ')})`, []);
		}
		try {
			await engine.rows(example.sql, []);
		} catch (error) {
			refused.push(`${example.id}: ${error instanceof Error ? error.message : String(error)}`);
		}
		for (const ledger of example.ledgers) await engine.rows(`DROP TABLE "${ledger}"`, []);
	}
	expect(refused).toEqual([]);
});

test('the day-by-day example returns a typed date and exact daily counts', async () => {
	const example = explorerConfig().examples.find((example) => example.id === 'scored-per-day');
	if (example === undefined) throw new Error('The day-by-day example is not configured.');
	const resolver = createRequire(import.meta.url);
	const engine = await nodeEngine((specifier) => resolver.resolve(specifier), engineExtensionRepository());
	const rows = await engine.rows(`
		WITH "summary-quality-evals" AS (
			SELECT * FROM (VALUES ('2026-10-01'), ('2026-10-01'), ('2026-10-02'), ('2026-10-03')) AS recorded(date)
		)
		SELECT typeof(date) AS date_type, date::VARCHAR AS date, scored::VARCHAR AS scored
		FROM (${example.sql})
	`, []);
	expect(rows).toEqual([
		{ date_type: 'DATE', date: '2026-10-01', scored: '2' },
		{ date_type: 'DATE', date: '2026-10-02', scored: '1' },
		{ date_type: 'DATE', date: '2026-10-03', scored: '1' }
	]);
});

test('offered examples require every ledger consent but not available data or an active family', () => {
	const payload = JSON.parse(readFileSync(path.join(repo, 'config', 'ledgers.json'), 'utf8'));
	const example = explorerConfig().examples.find((example) => offersExample(parseLedgerCatalog(payload), example));
	expect(example, 'at least one configured example must be offered').toBeDefined();
	if (example === undefined) throw new Error('No consented example');
	for (const family of payload.families) family.lifecycle_status = 'retired';
	expect(offersExample(parseLedgerCatalog(payload), example)).toBe(true);
	for (const family of payload.families) {
		for (const entry of family.ledgers) {
			if (entry.name === example.ledgers[0]) entry.publish_to_data_explorer = false;
		}
	}
	expect(offersExample(parseLedgerCatalog(payload), example)).toBe(false);
	expect(offersExample(parseLedgerCatalog(payload), { ledgers: ['unregistered-ledger'] })).toBe(false);
});