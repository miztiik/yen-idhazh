import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { seatPaths } from '../lock-heavy-gates.ts';

const FRONTEND = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CLI = join(FRONTEND, 'scripts/lock-heavy-gates.ts');
// Each gate writes its own file, so two gates ending at once cannot lose a reading.
const GATE = 'const [, file, hold] = process.argv; const start = process.hrtime.bigint(); '
	+ 'setTimeout(() => require("node:fs").writeFileSync(file, `${start} ${process.hrtime.bigint()}`), Number(hold));';

function folder(run) {
	const parent = resolve(FRONTEND, '../backend/var/checks/lock-tests');
	mkdirSync(parent, { recursive: true });
	const root = mkdtempSync(join(parent, 'lock-'));
	return Promise.resolve(run(root)).finally(() => rmSync(root, { recursive: true, force: true }));
}

// A developer machine: a CI runner never takes the lock, and this suite may run on one.
const developer = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'CI'));

function locked(lock, command, { flags = [], env = developer(), cwd = dirname(lock) } = {}) {
	const args = [CLI, '--lock-file', lock, '--retry-every', '0.05', ...flags, '--', ...command];
	return spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', timeout: 120_000 });
}

function together(commands, env, cwd) {
	return Promise.all(commands.map((args) => new Promise((accept, reject) => {
		const child = spawn(process.execPath, [CLI, ...args], { cwd, env, stdio: ['ignore', 'ignore', 'pipe'] });
		let errors = '';
		child.stderr.on('data', (chunk) => { errors += chunk; });
		child.once('error', reject);
		child.once('close', (code) => accept({ code, errors }));
	})));
}

/** The most gates running at one instant; an end sorts before a start, so a hand-over is no overlap. */
function mostAtOnce(files) {
	const events = files.flatMap((file) => {
		const [start, end] = readFileSync(file, 'utf8').split(' ').map(BigInt);
		return [[start, 1], [end, -1]];
	}).sort((left, right) => left[0] === right[0] ? left[1] - right[1] : left[0] < right[0] ? -1 : 1);
	let running = 0;
	return Math.max(0, ...events.map(([, step]) => (running += step)));
}

test('no more gates run at once than there are seats, and every seat goes back', () => folder(async (root) => {
	const lock = join(root, 'gate.lock');
	const marks = Array.from({ length: 5 }, (_, index) => join(root, `mark-${index}`));
	const results = await together(marks.map((mark) => ['--lock-file', lock, '--retry-every', '0.05', '--seats', '2',
		'--', process.execPath, '-e', GATE, mark, '300']), developer(), root);
	assert.deepEqual(results.map((result) => result.code), [0, 0, 0, 0, 0], JSON.stringify(results));
	assert.ok(mostAtOnce(marks) <= 2, `more than two gates ran at once: ${mostAtOnce(marks)}`);
	for (const seat of seatPaths(lock, 2)) assert.equal(existsSync(seat), false, seat);
}));

test('a waiter names the holder, then runs the gate rather than failing it', () => folder((root) => {
	const lock = join(root, 'gate.lock');
	// This test's own process is alive, so the record is never reclaimed.
	const standing = JSON.stringify({ pid: process.pid, worktree: '/some/other/worktree',
		command: 'npm run test:browser', created_at: Date.now() / 1000 - 42 });
	writeFileSync(lock, standing);
	const mark = join(root, 'mark');
	const done = locked(lock, [process.execPath, '-e', GATE, mark, '0'], { flags: ['--seats', '1', '--timeout', '0.2'] });
	assert.equal(done.status, 0, done.stderr);
	for (const words of [`pid ${process.pid}`, '/some/other/worktree', 'npm run test:browser', 'gave up waiting']) {
		assert.ok(done.stderr.includes(words), done.stderr);
	}
	assert.match(done.stderr, /held for \d+ s/);
	assert.ok(existsSync(mark), 'the gate did not run');
	assert.equal(readFileSync(lock, 'utf8'), standing);
}));

test('a lock whose holder is gone is taken back', () => folder((root) => {
	const lock = join(root, 'gate.lock');
	const gone = spawnSync(process.execPath, ['-e', ''], { encoding: 'utf8' });
	writeFileSync(lock, JSON.stringify({ pid: gone.pid, worktree: '/a/crashed/worktree', command: 'npm run build',
		created_at: Date.now() / 1000 }));
	const done = locked(lock, [process.execPath, '-e', ''], { flags: ['--seats', '1', '--timeout', '5'] });
	assert.equal(done.status, 0, done.stderr);
	assert.match(done.stderr, new RegExp(`reclaimed the gate lock: pid ${gone.pid} is gone`));
	assert.doesNotMatch(done.stderr, /gave up/);
	assert.equal(existsSync(lock), false);
}));

test('the gate keeps its exit code, a shim such as npm runs, and CI locks nothing', () => folder((root) => {
	const lock = join(root, 'gate.lock');
	assert.equal(locked(lock, [process.execPath, '-e', 'process.exitCode = 3']).status, 3);
	assert.equal(existsSync(lock), false);
	const npm = locked(lock, ['npm', '--version']);
	assert.equal(npm.status, 0, npm.stderr);
	assert.match(npm.stdout, /^\d+\.\d+\.\d+/);
	const runner = locked(lock, [process.execPath, '-e', 'process.stdout.write(String(require("node:fs").existsSync(process.argv[1])))', lock],
		{ env: { ...developer(), CI: 'true' } });
	assert.equal(runner.stdout, 'false', runner.stderr);
}));

test('a command with no seat or no gate is refused', () => folder((root) => {
	const lock = join(root, 'gate.lock');
	const none = locked(lock, [process.execPath, '-e', ''], { flags: ['--seats', '0'] });
	assert.equal(none.status, 2);
	assert.match(none.stderr, /at least one seat/);
	assert.match(spawnSync(process.execPath, [CLI], { encoding: 'utf8' }).stderr, /after a `--`/);
}));
