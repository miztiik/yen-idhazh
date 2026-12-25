/** Do the staged readers agree after the hardware and serving records split? */
import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { platformMixQuery, servingSpeedQuery } from '../src/lib/console/queries/machine';
import { createOwnedView, dropOwnedViews } from '../src/lib/data/ask-reader';
import { nodeEngine } from '../src/lib/data/engine';
import { engineExtensionRepository, explorerConfig } from '../src/lib/server/config';
import { sliceFromDisk } from '../src/lib/server/ledger-disk';
import { backendPython } from './support/backend-python';
import { buildCanaryDay } from './support/build-canary-day';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FRONTEND = path.join(REPO, 'frontend');
const EARLIER = '2026-07-11';
const YESTERDAY = '2026-08-19';
const TODAY = '2026-08-20';
let canary: string;
let staged: string;

function python(args: string[]): string {
	return execFileSync(backendPython(REPO), args, {
		cwd: REPO, encoding: 'utf8',
		env: { ...process.env, PYTHONPATH: path.join(REPO, 'backend') }
	});
}

test.beforeAll(() => {
	test.setTimeout(300_000);
	canary = test.info().outputPath('native-canary');
	const digest = path.join(canary, 'digest');
	const state = path.join(canary, 'state');
	buildCanaryDay(REPO, digest, state);
	execFileSync(process.execPath, [
		path.join('scripts', 'build-canary.mjs'), '--fixtures-only', '--fixture-root', canary
	], {
		cwd: FRONTEND, env: { ...process.env, IDHAZH_PYTHON: backendPython(REPO) }
	});

	const build = test.info().outputPath('publication');
	mkdirSync(build, { recursive: true });
	execFileSync(process.execPath, [path.join(FRONTEND, 'scripts', 'stage-publication.mjs')], {
		cwd: build, env: { ...process.env, DIGEST_ROOT: digest, STATE_ROOT: state }
	});
	staged = path.join(build, 'static');
});

test('the audit and the console band prefer one paired observation and keep hosts without a match', async () => {
	const state = path.join(staged, 'state');
	const hosts = await sliceFromDisk(state, platformMixQuery.ledger, {
		...platformMixQuery, from: EARLIER, to: TODAY
	});
	const serving = await sliceFromDisk(state, servingSpeedQuery.ledger, {
		...servingSpeedQuery, from: EARLIER, to: TODAY
	});
	expect([hosts.state, serving.state]).toEqual(['ok', 'ok']);
	expect(hosts.rows).toContainEqual(expect.objectContaining({
		version: '2026-11-26', run_id: `${TODAY}-2`, task_name: 'work'
	}));
	expect(serving.rows).toHaveLength(5);

	const auditInput = {
		roots: [state, path.join(canary, 'state')],
		runs: [`${TODAY}-2`, `${YESTERDAY}-1`, `${TODAY}-1`, `${EARLIER}-1`],
		configRoot: path.join(REPO, 'config')
	};
	const audit = JSON.parse(execFileSync('bun', ['-e', [
		'import { readConsoleBandHostEvidence } from "./src/read-console-band-host-evidence.ts";',
		'const input = await Bun.stdin.json();',
		'const proof = [];',
		'for (const stateRoot of input.roots) for (const runId of input.runs) {',
		'  const evidence = await readConsoleBandHostEvidence({ stateRoot, configRoot: input.configRoot, days: [runId.slice(0, 10)], runId });',
		'  const totals = evidence.hostReadings.flatMap(reading => reading.totals === null ? [] : [reading.totals]);',
		'  proof.push([totals.reduce((sum, row) => sum + row.tokens, 0), totals.reduce((sum, row) => sum + row.seconds, 0), totals.length]);',
		'}',
		'console.log(JSON.stringify(proof));'
	].join('\n')], {
		cwd: path.join(REPO, 'backend', 'digest-publication'),
		input: JSON.stringify(auditInput),
		encoding: 'utf8'
	}));
	const expected = [[3362, 80 + 83.73, 2], [2160, 117.74 + 78.18, 2], [0, 0, 0], [0, 0, 0]];
	expect(audit).toEqual([...expected, ...expected]);
	const late = JSON.parse(execFileSync('bun', ['-e', [
		'import { TaskPerformanceRawContracts } from "@idhazh/common-contracts";',
		'import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";',
		'import { readPrivateRawDay } from "@idhazh/ledger-file-writer";',
		'const input = await Bun.stdin.json();',
		'const catalog = parseLedgerCatalog(JSON.parse(await Bun.file(`${input.configRoot}/ledgers.json`).text()));',
		'const entry = catalog.require("task-performance");',
		'const family = catalog.families.find(candidate => candidate.ledgers.some(ledger => ledger.name === entry.name));',
		'if (family === undefined) throw new Error("task-performance has no family");',
		'const registration = { name: entry.name, family: family.name, grain: entry.grain, lifecycle_status: family.lifecycle_status, prefix: entry.prefix.split("/") };',
		'const rows = [];',
		'for await (const file of readPrivateRawDay(input.stateRoot, registration, input.day, TaskPerformanceRawContracts)) {',
		'  rows.push(...file.rows.map(held => held.row));',
		'}',
		'console.log(JSON.stringify(rows));'
	].join('\n')], {
		cwd: path.join(REPO, 'backend', 'digest-publication'),
		input: JSON.stringify({
			stateRoot: path.join(canary, 'state'),
			configRoot: path.join(REPO, 'config'),
			day: EARLIER
		}),
		encoding: 'utf8'
	}));
	expect(late).toContainEqual(expect.objectContaining({ 'llamacpp:prompt_tokens_total': 5000 }));

	const band = JSON.parse(execFileSync('bun', ['-e', [
		'import { consoleBandMachineFacts } from "./src/console-band-machine.ts";',
		'import { readConsoleBandHostEvidence } from "./src/read-console-band-host-evidence.ts";',
		'const evidence = await readConsoleBandHostEvidence(await Bun.stdin.json());',
		'console.log(JSON.stringify(consoleBandMachineFacts(evidence.hostReadings, {})));'
	].join('\n')], {
		cwd: path.join(REPO, 'backend', 'digest-publication'),
		input: JSON.stringify({ stateRoot: state, configRoot: path.join(REPO, 'config'), days: [TODAY] }),
		encoding: 'utf8'
	}));
	expect([band.read_shards, band.read_spread]).toEqual([2, 30 / (962 / 83.73)]);
});

test('the Explorer host view hides the retired timer and preserves saved throughput', async () => {
	const example = explorerConfig().examples.find(({ id }) => id === 'throughput-by-machine');
	if (example === undefined) throw new Error('The saved throughput question is missing.');
	const engine = await nodeEngine(createRequire(import.meta.url).resolve, engineExtensionRepository());
	const [year, month, day] = TODAY.split('-');
	const file = (ledger: string) => path.join(staged, 'state', 'compact', ledger, 'daily', year, month, `${day}.parquet`);
	const hostPath = file('host-fingerprint');
	const retainedPath = test.info().outputPath('retained-host.parquet');
	const hardwarePath = test.info().outputPath('hardware-only.parquet');
	// Give the same staged facts both physical layouts without editing an archive.
	python(['-c', [
		'import sys',
		'import pyarrow as pa',
		'import pyarrow.parquet as pq',
		'table = pq.read_table(sys.argv[1])',
		'legacy = ["model_load_ms", "server_prompt_tokens", "server_prompt_seconds"]',
		'clock = pa.array([45] * table.num_rows, type=pa.int64())',
		'pq.write_table(table.append_column("job_seconds", clock), sys.argv[2])',
		'pq.write_table(table.drop_columns(legacy), sys.argv[3])'
	].join('\n'), hostPath, retainedPath, hardwarePath]);
	const host = await engine.register(readFileSync(retainedPath));
	const task = await engine.register(readFileSync(file('task-performance')));
	const hardware = await engine.register(readFileSync(hardwarePath));
	try {
		const run = () => engine.rows(
			`SELECT cpu_model, prompt_tokens_per_second, jobs::INTEGER AS jobs FROM (${example.sql})`, []
		);
		await createOwnedView(engine, 'task-performance', [{ name: task, window: null }], false);
		await createOwnedView(engine, 'host-fingerprint', [
			{ name: host, window: { from: TODAY, to: TODAY } },
			{ name: hardware, window: { from: YESTERDAY, to: YESTERDAY } }
		], false);
		const columns = (await engine.rows('DESCRIBE "host-fingerprint"', [])).map(row => row.column_name);
		expect(columns).toEqual(expect.arrayContaining(['model_load_ms', 'server_prompt_tokens', 'server_prompt_seconds']));
		expect(columns).not.toContain('job_seconds');
		const rows = await engine.rows('SELECT * FROM "host-fingerprint" ORDER BY covers, run_id, shard', []);
		expect(rows.map(row => row.covers)).toEqual(Array(8).fill(TODAY));
		expect(rows.every(row => !Object.hasOwn(row, 'job_seconds'))).toBe(true);
		await expect(engine.rows('SELECT job_seconds FROM "host-fingerprint"', [])).rejects.toThrow(/job_seconds/);
		const current = { cpu_model: expect.any(String), prompt_tokens_per_second: 30, jobs: 1 };
		expect(await run()).toEqual([
			current, { cpu_model: null, prompt_tokens_per_second: 962 / 83.73, jobs: 1 }
		]);
		await createOwnedView(engine, 'host-fingerprint', [{ name: hardware, window: null }], false);
		expect(await run()).toEqual([current]);
		await createOwnedView(engine, 'task-performance', [{ name: task, window: null }], true);
		expect(await run()).toEqual([]);
	} finally {
		await dropOwnedViews(engine);
		await engine.drop([host, task, hardware]);
	}
});
