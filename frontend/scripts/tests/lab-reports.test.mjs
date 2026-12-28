import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { numberedReports } from '../lab-reports.mjs';

test('finds each day\'s reports by counting up, inside the configured days', () => {
	const root = mkdtempSync(join(tmpdir(), 'lab-reports-'));
	try {
		const folder = join(root, 'lab', 'small-model-tests');
		mkdirSync(folder, { recursive: true });
		for (const id of ['20261225-1', '20261225-2', '20261225-4', '20261224-1', '20261201-1']) {
			writeFileSync(join(folder, `${id}.html`), '');
		}
		assert.deepEqual(numberedReports(root, 3, new Date('2026-12-25T00:30:00Z')), [
			'lab/small-model-tests/20261225-1.html',
			'lab/small-model-tests/20261225-2.html',
			'lab/small-model-tests/20261224-1.html'
		]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
