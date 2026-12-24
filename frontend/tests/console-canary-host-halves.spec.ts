/** Do the staged readers agree after the hardware and serving records split? */
import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fleetJobs } from '../src/lib/charts/fleet';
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

test('Hardware and the audit prefer one paired observation and keep hosts without a match', async () => {
	const state = path.join(staged, 'state');
	const hosts = await sliceFromDisk(state, platformMixQuery.ledger, {
		...platformMixQuery, from: EARLIER, to: TODAY
	});
	const serving = await sliceFromDisk(state, servingSpeedQuery.ledger, {
		...servingSpeedQuery, from: EARLIER, to: TODAY
	});
	expect([hosts.state, serving.state]).toEqual(['ok', 'ok']);
	expect(hosts.rows).toContainEqual(expect.objectContaining({
		version: '2026-11-26', run_id: `${TODAY}-2`, task_name: 'work',
		server_prompt_tokens: null, server_prompt_seconds: null,
	}));
	expect(serving.rows).toHaveLength(5);
	const jobs = fleetJobs(hosts.rows, serving.rows);
	expect(jobs).toHaveLength(16);
	expect(fleetJobs(hosts.rows)).toHaveLength(jobs.length);
	const work = (run: string) => jobs.filter((job) => job.runId === run &&
		(job.taskName ?? job.job) === 'work').sort((a, b) => a.shard! - b.shard!);
	expect(work(`${TODAY}-2`).map((job) => job.rate)).toEqual([30, 962 / 83.73]);
	expect(work(`${YESTERDAY}-1`).map((job) => job.rate)).toEqual([1300 / 117.74, 860 / 78.18]);
	expect(work(`${TODAY}-1`).map((job) => job.rate)).toEqual([null, null]);
	expect(work(`${EARLIER}-1`).map((job) => job.rate)).toEqual([null, null]);
	expect(jobs.find((job) => job.pipelineName === 'council')).toMatchObject({
		rate: null, councilSpeed: { prefill: 40, generation: 4 }
	});

	const audit = [
		'import json, sys',
		'from pathlib import Path',
		'from idhazh import ledger',
		'from idhazh.contracts.ledger_name import LedgerName',
		'from idhazh.contracts.task_performance import TaskPerformanceRow',
		'from utilities.reconcile_prefill import reconcile',
		'roots = [Path(sys.argv[1]), Path(sys.argv[2])]',
		'runs = [reconcile(root, run_id=run) for root in roots for run in sys.argv[3:]]',
		'late = ledger.load_days(roots[1], LedgerName.TASK_PERFORMANCE, [sys.argv[6][:10]], model=TaskPerformanceRow)',
		'assert len(late) == 1 and late[0].prompt_tokens_total == 5000',
		'print(json.dumps([[r.server.tokens, r.server.seconds, r.server.parts] for r in runs]))'
	].join('\n');
	const expected = [[3362, 80 + 83.73, 2], [2160, 117.74 + 78.18, 2], [0, 0, 0], [0, 0, 0]];
	const proof = JSON.parse(python(['-c', audit, state, path.join(canary, 'state'),
		`${TODAY}-2`, `${YESTERDAY}-1`, `${TODAY}-1`, `${EARLIER}-1`]));
	expect(proof).toEqual([...expected, ...expected]);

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
