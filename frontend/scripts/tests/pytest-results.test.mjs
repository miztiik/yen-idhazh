import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { REPO } from '../build-state.ts';
import { pytestCounts } from '../test-results.ts';

test('real pytest collection output is not executed-test evidence', () => {
	const directory = mkdtempSync(join(tmpdir(), 'idhazh-pytest-report-'));
	const local = join(REPO, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
	const python = process.env.IDHAZH_PYTHON || (existsSync(local) ? local : 'python');
	const env = { ...process.env };
	delete env.PYTEST_ADDOPTS;
	try {
		const file = join(directory, 'test_example.py');
		const report = join(directory, 'report.xml');
		writeFileSync(file, 'def test_example():\n    assert True\n');
		const args = ['-m', 'pytest', '-o', 'addopts=', '-q', '--junitxml', report, file];
		execFileSync(python, [...args, '--collect-only'], { cwd: directory, env, stdio: 'pipe' });
		assert.throws(() => pytestCounts(python, report, env), /No tests executed/);
		execFileSync(python, args, { cwd: directory, env, stdio: 'pipe' });
		assert.deepEqual(pytestCounts(python, report, env), { passed: 1, failed: 0, skipped: 0 });
	} finally { rmSync(directory, { recursive: true, force: true }); }
});
